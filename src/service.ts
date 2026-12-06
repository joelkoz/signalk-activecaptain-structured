// The service: settings, store, engine and projection behind one object that
// the providers, routes and panel use.

import {
  buildTemplate,
  enabledFieldKeys,
  normalize,
  projectWaypoint,
  templateKey,
  waypointId,
  type NormalizedPoi,
  type TemplateResource,
  type WaypointResource
} from './ac/mapping'
import { POI_TYPES, type Bbox, type PoiType } from './ac/types'
import type { AcClient } from './ac/client'
import { DeltaCoalescer } from './engine/deltas'
import { Engine } from './engine/engine'
import type { RateLimiter } from './engine/rate'
import { saveSettings, type Settings } from './settings'
import { bboxAround, bboxCentre, type Position } from './store/geo'
import type { GeoQuery, Removed, Store } from './store/store'

/** Areas answered this recently get live serve-switch deltas. */
export const AREA_LOG_MS = 2 * 3_600_000
const AREA_LOG_MAX = 200
const NORM_CACHE_MAX = 5000
/** Most waypoints one query answers (nearest first). */
export const MAX_RESULTS = 2000

export interface ServiceDeps {
  store: Store
  client: AcClient
  limiter: RateLimiter
  settings: Settings
  settingsPath?: string
  sendDelta: (values: { path: string; value: unknown }[]) => void
  debug: (msg: string) => void
  error: (msg: string) => void
  now?: () => number
}

export class QueryError extends Error {}
/** A query with neither a position nor a bbox: refused by design (see parseQuery). */
export class NoAreaQueryError extends QueryError {}

/** Parses `[lon, lat]`, `"lon,lat"` or `{latitude, longitude}`. */
export function parsePosition(v: unknown): Position | undefined {
  let lon: unknown
  let lat: unknown
  if (Array.isArray(v)) [lon, lat] = v
  else if (typeof v === 'string') [lon, lat] = v.replace(/[[\]\s]/g, '').split(',').map(Number)
  else if (v && typeof v === 'object') {
    lat = (v as Position).latitude
    lon = (v as Position).longitude
  }
  lon = typeof lon === 'string' ? Number(lon) : lon
  lat = typeof lat === 'string' ? Number(lat) : lat
  if (typeof lon !== 'number' || typeof lat !== 'number') return undefined
  if (!Number.isFinite(lon) || !Number.isFinite(lat) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return undefined
  return { latitude: lat, longitude: lon }
}

/** Parses `[west, south, east, north]` (array or comma string). */
export function parseBbox(v: unknown): Bbox | undefined {
  const a = Array.isArray(v)
    ? v.map(Number)
    : typeof v === 'string'
      ? v.replace(/[[\]\s]/g, '').split(',').map(Number)
      : undefined
  if (!a || a.length !== 4 || !a.every(Number.isFinite)) return undefined
  const [west, south, east, north] = a
  if (Math.abs(south) > 90 || Math.abs(north) > 90 || south > north) return undefined
  if (Math.abs(west) > 180 || Math.abs(east) > 180) return undefined
  return { west, south, east, north }
}

function parseNumber(v: unknown): number | undefined {
  const n = typeof v === 'string' ? Number(v) : v
  return typeof n === 'number' && Number.isFinite(n) && n >= 0 ? n : undefined
}

export class Service {
  readonly store: Store
  readonly client: AcClient
  readonly limiter: RateLimiter
  readonly engine: Engine
  private settings: Settings
  private readonly deltas: DeltaCoalescer
  private areaLog: { bbox: Bbox; at: number }[] = []
  private normCache = new Map<string, { fetchedAt: number; n: NormalizedPoi }>()
  private enabledCache = new Map<PoiType, Set<string>>()
  private readonly now: () => number

  constructor(private readonly d: ServiceDeps) {
    this.store = d.store
    this.client = d.client
    this.limiter = d.limiter
    this.settings = d.settings
    this.now = d.now ?? Date.now
    this.limiter.setRate(this.settings.ratePerSecond)
    this.deltas = new DeltaCoalescer(d.sendDelta)
    this.engine = new Engine({
      store: d.store,
      client: d.client,
      getSettings: () => this.settings,
      onPoint: (acId, t, lat, lon) => this.pointChanged(acId, t, lat, lon),
      onRemoved: (removed) => this.removed(removed),
      debug: d.debug,
      error: d.error,
      now: this.now
    })
  }

  start(): void {
    this.engine.start()
  }

  async stop(): Promise<void> {
    await this.engine.stop()
    this.deltas.flush()
    this.deltas.clear()
  }

  getSettings(): Settings {
    return this.settings
  }

  /** A point served by id (getResource): counts as recently served for eviction. */
  markServed(acId: string): void {
    this.store.markServed([acId], this.now())
  }

  servedTypes(): PoiType[] {
    return this.settings.servedTypes
  }

  enabledFields(t: PoiType): Set<string> {
    let s = this.enabledCache.get(t)
    if (!s) {
      s = enabledFieldKeys(t, this.settings.fields[t])
      this.enabledCache.set(t, s)
    }
    return s
  }

  // ---- projection ----

  /**
   * The normalised record. With `fetchedAt` known (a query row carries it),
   * a cache hit skips reading and decompressing the stored record.
   */
  private normalized(acId: string, fetchedAt?: number): { n: NormalizedPoi; fetchedAt: number } | undefined {
    const cached = this.normCache.get(acId)
    if (cached && fetchedAt !== undefined && cached.fetchedAt === fetchedAt) return this.touch(acId, cached)
    const raw = this.store.getRaw(acId)
    if (!raw) return undefined
    if (cached && cached.fetchedAt === raw.fetchedAt) return this.touch(acId, cached)
    const n = normalize(raw.raw)
    if (!n) return undefined
    const entry = { n, fetchedAt: raw.fetchedAt }
    this.normCache.set(acId, entry)
    if (this.normCache.size > NORM_CACHE_MAX) {
      const oldest = this.normCache.keys().next().value
      if (oldest !== undefined) this.normCache.delete(oldest)
    }
    return entry
  }

  private touch<T>(acId: string, e: T & { n: NormalizedPoi; fetchedAt: number }): T & { n: NormalizedPoi; fetchedAt: number } {
    // Re-insert to keep the Map in least-recently-used order.
    this.normCache.delete(acId)
    this.normCache.set(acId, e)
    return e
  }

  /** The projected waypoint of a complete, served point. */
  waypoint(acId: string, fetchedAt?: number): WaypointResource | undefined {
    const e = this.normalized(acId, fetchedAt)
    if (!e || !this.settings.servedTypes.includes(e.n.poiType)) return undefined
    return projectWaypoint(e.n, this.enabledFields(e.n.poiType), new Date(e.fetchedAt).toISOString())
  }

  /**
   * A point was saved. A delta goes out only when the point lies in an area a
   * client asked about recently: nobody else can be showing it, and on
   * servers that drop the delta's v2 flag every delta lands in the v1 data
   * model, which is never pruned.
   */
  private pointChanged(acId: string, t: PoiType, lat: number, lon: number): void {
    this.normCache.delete(acId)
    if (!this.settings.servedTypes.includes(t) || !this.inRecentArea(lat, lon)) return
    const wp = this.waypoint(acId)
    if (wp) this.deltas.push(waypointId(acId), wp)
  }

  /** Deleted points: a null delta where a client may be showing them (same gate). */
  private removed(removed: readonly Removed[]): void {
    for (const r of removed) {
      this.normCache.delete(r.acId)
      if (this.inRecentArea(r.lat, r.lon)) this.deltas.push(waypointId(r.acId), null)
    }
  }

  private inRecentArea(lat: number, lon: number): boolean {
    const since = this.now() - AREA_LOG_MS
    return this.areaLog.some(
      (a) =>
        a.at > since &&
        lat >= a.bbox.south &&
        lat <= a.bbox.north &&
        (a.bbox.west <= a.bbox.east
          ? lon >= a.bbox.west && lon <= a.bbox.east
          : lon >= a.bbox.west || lon <= a.bbox.east)
    )
  }

  // ---- the waypoints provider ----

  /** Parses a provider query. Throws QueryError for a query it must reject. */
  parseQuery(query: Record<string, unknown>): GeoQuery {
    const q: GeoQuery = { types: this.settings.servedTypes }
    const limit = parseNumber(query.limit)
    if (limit !== undefined) q.limit = Math.floor(limit)
    const position = query.position !== undefined ? parsePosition(query.position) : undefined
    const distance = parseNumber(query.distance)
    const bbox = query.bbox !== undefined ? parseBbox(query.bbox) : undefined
    if (query.position !== undefined && !position) throw new QueryError('invalid position')
    if (query.bbox !== undefined && !bbox) throw new QueryError('invalid bbox')
    if (position) q.position = position
    if (distance !== undefined) q.distance = distance
    if (bbox) q.bbox = bbox
    // A limit alone is rejected too: Freeboard probes with `limit=N+1` and
    // treats a rejection as a large source, so it then asks by area, which is
    // what tells this plugin where to fetch. Answering the probe from a store
    // that is still small would make it load once and never ask again.
    if (!position && !bbox) throw new NoAreaQueryError('positioned query required (position + distance, or bbox)')
    const geo = (position && distance !== undefined) || bbox
    if (!geo) throw new QueryError('positioned query required (position + distance, or bbox)')
    return q
  }

  listWaypoints(query: Record<string, unknown>): Record<string, WaypointResource> {
    const q = this.parseQuery(query)
    // Projection runs on the event loop: answer at most the nearest MAX_RESULTS.
    q.limit = Math.min(q.limit ?? MAX_RESULTS, MAX_RESULTS)
    const rows = this.store.query(q) ?? []
    if (rows.length === MAX_RESULTS) this.d.debug(`query answered with the nearest ${MAX_RESULTS} points (cap)`)
    // A viewed area: queue its cells, remember it for live switch deltas.
    let area: Bbox | undefined
    let centre: Position | undefined
    if (q.position && q.distance !== undefined) {
      area = bboxAround(q.position, q.distance)
      centre = q.position
    } else if (q.bbox) {
      area = q.bbox
      centre = q.position ?? bboxCentre(q.bbox)
    }
    if (area && centre) {
      this.engine.viewed(area, centre)
      this.logArea(area)
    }
    const out: Record<string, WaypointResource> = {}
    const served: string[] = []
    for (const r of rows) {
      const wp = this.waypoint(r.acId, r.fetchedAt)
      if (!wp) continue
      out[waypointId(r.acId)] = wp
      served.push(r.acId)
    }
    this.store.markServed(served, this.now())
    return out
  }

  private logArea(bbox: Bbox): void {
    const now = this.now()
    this.areaLog = this.areaLog.filter((a) => a.at > now - AREA_LOG_MS)
    this.areaLog.push({ bbox, at: now })
    if (this.areaLog.length > AREA_LOG_MAX) this.areaLog.splice(0, this.areaLog.length - AREA_LOG_MAX)
  }

  /** Ids of complete points of the given types inside recently answered areas. */
  private idsInRecentAreas(types: PoiType[]): string[] {
    const now = this.now()
    const ids = new Set<string>()
    for (const a of this.areaLog) {
      if (a.at <= now - AREA_LOG_MS) continue
      for (const r of this.store.query({ bbox: a.bbox, types }) ?? []) ids.add(r.acId)
    }
    return [...ids]
  }

  // ---- the templates provider ----

  templates(): Record<string, TemplateResource> {
    const out: Record<string, TemplateResource> = {}
    for (const t of this.settings.servedTypes) out[templateKey(t)] = buildTemplate(t, this.enabledFields(t))
    return out
  }

  // ---- settings ----

  /** Applies validated settings: live serve-switch deltas, replanning. */
  updateSettings(next: Settings): void {
    const prev = this.settings
    this.settings = next
    this.enabledCache.clear()
    if (this.d.settingsPath) saveSettings(this.d.settingsPath, next)
    this.limiter.setRate(next.ratePerSecond)

    const off = prev.servedTypes.filter((t) => !next.servedTypes.includes(t))
    const on = next.servedTypes.filter((t) => !prev.servedTypes.includes(t))
    if (off.length) for (const id of this.idsInRecentAreas(off)) this.deltas.push(waypointId(id), null)
    if (on.length) {
      for (const id of this.idsInRecentAreas(on)) {
        const wp = this.waypoint(id)
        if (wp) this.deltas.push(waypointId(id), wp)
      }
    }
    this.engine.settingsChanged()
  }

  refreshCell(cell: string): void {
    this.engine.refreshCell(cell)
  }

  /** Deletes everything outside the selected cells. */
  clearViewed(): number {
    const removed = this.store.clearViewed(new Set(this.settings.cells))
    this.removed(removed)
    return removed.length
  }

  status(): Record<string, unknown> {
    const e = this.engine.status()
    const counts = this.store.counts()
    const byType = this.store.countsByType()
    return {
      online: e.online,
      offlineSince: e.offlineSince ? new Date(e.offlineSince).toISOString() : null,
      activity: e.activity,
      listing: e.listing,
      queue: { p0: e.queue[0], p1: e.queue[1], p2: e.queue[2], p3: e.queue[3], total: e.queue.reduce((a, b) => a + b, 0) },
      ratePerSecond: this.limiter.getRate(),
      backoffMs: this.limiter.getBackoff(),
      requests: this.client.requests,
      storeBytes: this.store.fileBytes(),
      storeBackend: this.store.backend,
      indexed: counts.indexed,
      complete: counts.complete,
      byType: Object.fromEntries(POI_TYPES.map((t) => [t, byType[t] ?? 0])),
      servedTypes: this.settings.servedTypes,
      viewedCells: e.viewedCells,
      lastError: e.lastError
    }
  }
}
