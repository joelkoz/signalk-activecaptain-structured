// The fetch engine: fills and refreshes the store from ActiveCaptain.
//
// One worker drains the work queue at the rate limiter's pace. Viewed areas
// (from provider queries) and selected pre-fetch cells feed it; finished
// points are reported through `onPoint` / `onRemoved` so the service can
// push deltas.

import { AcHttpError, AcNetworkError, type AcClient } from '../ac/client'
import { normalize } from '../ac/mapping'
import { isPoiType, type Bbox, type PoiType } from '../ac/types'
import type { Settings } from '../settings'
import type { Removed, Store } from '../store/store'
import { cellBbox, cellCentre, nearestCells, type Position } from '../store/geo'
import { WorkQueue, itemKey, type Priority, type WorkItem } from './queue'
import { sleep } from './rate'

const HOUR = 3_600_000
const DAY = 24 * HOUR

export const VIEWED_LIST_TTL_MS = DAY
export const SELECTED_LIST_TTL_MS = 7 * DAY
export const MAX_VIEWED_CELLS = 9
export const OFFLINE_RETRY_MS = 60_000
export const P0_TIMEOUT_MS = 10_000
const PLAN_INTERVAL_MS = HOUR
const MAX_ATTEMPTS = 5
const EVICT_EVERY_SAVES = 500

export interface EngineDeps {
  store: Store
  client: AcClient
  getSettings: () => Settings
  /** A point was saved (new or refreshed). */
  onPoint: (acId: string, poiType: PoiType, lat: number, lon: number) => void
  /** Complete points were deleted (gone from ActiveCaptain, or evicted). */
  onRemoved: (removed: Removed[]) => void
  debug: (msg: string) => void
  error: (msg: string) => void
  now?: () => number
  sleep?: (ms: number) => Promise<void>
}

export interface EngineStatus {
  online: boolean
  offlineSince: number | null
  queue: [number, number, number, number]
  activity: string
  /** The cell being listed now, and the points found in it so far. */
  listing: { cell: string; found: number } | null
  viewedCells: string[]
  lastError: string | null
}

export class Engine {
  readonly queue = new WorkQueue()
  private running = false
  private online = true
  private offlineSince: number | null = null
  private activity = 'idle'
  private listing: { cell: string; found: number } | null = null
  private lastError: string | null = null
  private viewedCells: string[] = []
  private viewedKey = ''
  private viewedAt = 0
  private refreshCells = new Set<string>()
  private attempts = new Map<string, number>()
  private p0Waiters = new Map<string, ((ok: boolean) => void)[]>()
  private savesSinceEvict = 0
  private planTimer: NodeJS.Timeout | undefined
  private loop: Promise<void> | undefined
  private abort = new AbortController()
  private readonly now: () => number

  constructor(private readonly d: EngineDeps) {
    this.now = d.now ?? Date.now
  }

  start(): void {
    if (this.running) return
    this.running = true
    this.abort = new AbortController()
    this.planSelected()
    this.planTimer = setInterval(() => {
      this.planSelected()
      this.evictIfNeeded()
    }, PLAN_INTERVAL_MS)
    this.planTimer.unref?.()
    this.loop = this.run()
  }

  async stop(): Promise<void> {
    this.running = false
    if (this.planTimer) clearInterval(this.planTimer)
    this.planTimer = undefined
    // Ends a rate-limit or offline wait and any request in flight.
    this.abort.abort(new Error('stopped'))
    this.queue.clear()
    for (const [, ws] of this.p0Waiters) for (const w of ws) w(false)
    this.p0Waiters.clear()
    await this.loop
  }

  status(): EngineStatus {
    return {
      online: this.online,
      offlineSince: this.offlineSince,
      queue: this.queue.depthByPriority(),
      activity: this.activity,
      listing: this.listing && { ...this.listing },
      viewedCells: [...this.viewedCells],
      lastError: this.lastError
    }
  }

  isOnline(): boolean {
    return this.online
  }

  private served(): Set<PoiType> {
    return new Set(this.d.getSettings().servedTypes)
  }

  private selected(): Set<string> {
    return new Set(this.d.getSettings().cells)
  }

  private maxAgeMs(): number {
    return this.d.getSettings().maxAgeDays * DAY
  }

  // ---- planning ----

  /** Queue the detail and refresh work of a listed cell at a priority. */
  private planCellDetails(cell: string, priority: Priority, refreshAll = false): void {
    const served = this.served()
    const now = this.now()
    const maxAge = this.maxAgeMs()
    for (const p of this.d.store.pointsInCell(cell)) {
      if (!served.has(p.poiType)) continue
      if (p.state !== 'complete') {
        this.queue.add({ kind: 'detail', acId: p.acId, cell, priority, lat: p.lat, lon: p.lon })
      } else if (refreshAll) {
        this.queue.add({ kind: 'detail', acId: p.acId, cell, priority, lat: p.lat, lon: p.lon })
      }
    }
    if (!refreshAll) {
      const { refresh } = this.d.store.workForCell(cell, maxAge, now)
      for (const id of refresh) {
        const s = this.d.store.getState(id)
        if (!s || !served.has(s.poiType)) continue
        const c = cellCentre(cell)
        this.queue.add({ kind: 'detail', acId: id, cell, priority: 3, lat: c.latitude, lon: c.longitude })
      }
    }
  }

  private planCell(cell: string, priority: Priority, ttlMs: number): void {
    const c = this.d.store.getCell(cell)
    const centre = cellCentre(cell)
    if (!c || c.listedAt === null || c.listedAt < this.now() - ttlMs) {
      this.queue.add({ kind: 'list', cell, priority, lat: centre.latitude, lon: centre.longitude })
    } else {
      this.planCellDetails(cell, priority)
    }
  }

  /** Selected pre-fetch cells: listed weekly, details at P2. */
  planSelected(): void {
    for (const cell of this.d.getSettings().cells) this.planCell(cell, 2, SELECTED_LIST_TTL_MS)
  }

  /**
   * A client looked at an area. Its cells (nearest the centre first, at most
   * MAX_VIEWED_CELLS) become P1 work; P1 work elsewhere drops to P2 if its
   * cell is selected, otherwise it is discarded.
   */
  viewed(area: Bbox, centre: Position): void {
    const cells = nearestCells(area, centre, MAX_VIEWED_CELLS)
    const key = [...cells].sort().join(',')
    this.queue.setFocus(centre)
    // Same cells as a moment ago: focus moved, nothing to replan.
    if (key === this.viewedKey && this.now() - this.viewedAt < 30_000) return
    this.viewedKey = key
    this.viewedAt = this.now()
    this.viewedCells = cells
    const keep = new Set(cells)
    const selected = this.selected()
    this.rewriteQueue((i) => {
      if (i.priority !== 1 || keep.has(i.cell)) return i
      return selected.has(i.cell) ? { ...i, priority: 2 } : undefined
    })
    for (const cell of cells) this.planCell(cell, 1, VIEWED_LIST_TTL_MS)
  }

  /** Web app "Refresh now": relist the cell and refetch all its points. */
  refreshCell(cell: string): void {
    this.refreshCells.add(cell)
    const c = cellCentre(cell)
    this.queue.add({ kind: 'list', cell, priority: 2, lat: c.latitude, lon: c.longitude })
  }

  /** Settings changed: drop work for types no longer served, replan. */
  settingsChanged(): void {
    const served = this.served()
    const selected = this.selected()
    const viewed = new Set(this.viewedCells)
    this.rewriteQueue((i) => {
      // P2 work for a cell no longer selected (and not in view) is dropped.
      if (i.priority === 2 && !selected.has(i.cell) && !viewed.has(i.cell) && !this.refreshCells.has(i.cell)) {
        return undefined
      }
      if (i.kind !== 'detail') return i
      const s = this.d.store.getState(i.acId)
      return s && !served.has(s.poiType) ? undefined : i
    })
    this.planSelected()
    for (const cell of this.viewedCells) this.planCell(cell, 1, VIEWED_LIST_TTL_MS)
  }

  /**
   * P0: fetch one point now (a route or destination waypoint). Resolves true
   * when it is complete within the timeout.
   */
  fetchNow(acId: string, timeoutMs = P0_TIMEOUT_MS): Promise<boolean> {
    const s = this.d.store.getState(acId)
    if (s?.state === 'complete') return Promise.resolve(true)
    if (!this.online || !this.running) return Promise.resolve(false)
    return new Promise((resolve) => {
      let done = false
      const finish = (ok: boolean) => {
        if (done) return
        done = true
        clearTimeout(t)
        resolve(ok)
      }
      const t = setTimeout(() => finish(false), timeoutMs)
      const list = this.p0Waiters.get(acId) ?? []
      list.push(finish)
      this.p0Waiters.set(acId, list)
      this.queue.add({ kind: 'detail', acId, cell: s?.cell ?? '', priority: 0, lat: 0, lon: 0 })
    })
  }

  /** Rewrites the queue, settling P0 callers and retry counts of dropped items. */
  private rewriteQueue(fn: (i: WorkItem) => WorkItem | undefined): void {
    this.queue.rewrite((i) => {
      const n = fn(i)
      if (!n) {
        this.attempts.delete(itemKey(i))
        if (i.kind === 'detail') this.settleP0(i.acId, false)
        else this.refreshCells.delete(i.cell)
      }
      return n
    })
  }

  private settleP0(acId: string, ok: boolean): void {
    const ws = this.p0Waiters.get(acId)
    if (!ws) return
    this.p0Waiters.delete(acId)
    for (const w of ws) w(ok)
  }

  private evictIfNeeded(): void {
    this.savesSinceEvict = 0
    const cap = this.d.getSettings().diskCapMB * 1024 * 1024
    const evicted = this.d.store.evict(cap, this.selected())
    if (evicted.length) {
      this.d.debug(`evicted ${evicted.length} points over the ${this.d.getSettings().diskCapMB} MB cap`)
      this.d.onRemoved(evicted)
    }
  }

  // ---- the worker ----

  /** Waits, ending early (without error) when the engine stops. */
  private async pause(ms: number): Promise<void> {
    try {
      await (this.d.sleep ? this.d.sleep(ms) : sleep(ms, this.abort.signal))
    } catch {
      // stopped
    }
  }

  private async run(): Promise<void> {
    while (this.running) {
      const item = this.queue.take()
      if (!item) {
        this.activity = 'idle'
        await this.queue.wait(60_000)
        continue
      }
      try {
        await this.exec(item)
        this.attempts.delete(itemKey(item))
        if (!this.online) {
          this.online = true
          this.offlineSince = null
          this.d.debug('ActiveCaptain reachable again')
        }
      } catch (e) {
        if (!this.running) break
        await this.failed(item, e)
      }
    }
    this.activity = 'stopped'
  }

  private async failed(item: WorkItem, e: unknown): Promise<void> {
    const msg = e instanceof Error ? e.message : String(e)
    if (e instanceof AcNetworkError) {
      if (this.online) {
        this.online = false
        this.offlineSince = this.now()
        this.d.debug(`ActiveCaptain unreachable (${msg}); serving the store`)
      }
      // P0 callers cannot wait a minute.
      if (item.kind === 'detail') this.settleP0(item.acId, false)
      // The most urgent item is retried once a minute; its success is the
      // signal that ActiveCaptain is reachable again.
      this.queue.add(item)
      this.activity = 'offline'
      await this.pause(OFFLINE_RETRY_MS)
      return
    }
    const key = itemKey(item)
    const n = (this.attempts.get(key) ?? 0) + 1
    this.lastError = msg
    if (e instanceof AcHttpError && (e.status === 429 || e.status >= 500) && n < MAX_ATTEMPTS) {
      this.attempts.set(key, n)
      this.queue.add(item)
      return
    }
    this.attempts.delete(key)
    this.d.error(`${key} failed: ${msg}`)
    if (item.kind === 'list') this.d.store.setCellError(item.cell, msg)
    else this.settleP0(item.acId, false)
  }

  private async exec(item: WorkItem): Promise<void> {
    if (item.kind === 'list') return this.execList(item)
    return this.execDetail(item)
  }

  private async execList(item: Extract<WorkItem, { kind: 'list' }>): Promise<void> {
    this.activity = `listing cell ${item.cell}`
    const listing = { cell: item.cell, found: 0 }
    this.listing = listing
    let list
    try {
      list = await this.d.client.listCell(cellBbox(item.cell), this.abort.signal, (found) => {
        listing.found = found
      })
    } finally {
      this.listing = null
    }
    const typed = list.points.filter((p): p is typeof p & { poiType: PoiType } => isPoiType(p.poiType))
    const inUnresolved = (lat: number, lon: number) =>
      list.unresolved.some((b) => lat >= b.south && lat <= b.north && lon >= b.west && lon <= b.east)
    const res = this.d.store.indexCell(item.cell, typed, this.now(), inUnresolved)
    if (res.removed.length) this.d.onRemoved(res.removed)
    if (res.kept) this.d.error(`cell ${item.cell}: the list was missing ${res.kept} stored points; kept them`)
    if (list.unresolved.length) {
      this.d.debug(`cell ${item.cell}: ${list.unresolved.length} clusters could not be split; their points are kept`)
    }
    const refreshAll = this.refreshCells.delete(item.cell)
    const viewed = this.viewedCells.includes(item.cell)
    const selected = this.selected().has(item.cell)
    const priority: Priority | undefined = refreshAll || selected ? (viewed ? 1 : 2) : viewed ? 1 : undefined
    if (priority !== undefined) this.planCellDetails(item.cell, priority, refreshAll)
    this.d.debug(
      `cell ${item.cell}: ${typed.length} listed, ${res.needDetail.length} new, ${res.changed.length} changed, ${res.removed.length} removed`
    )
  }

  private async execDetail(item: Extract<WorkItem, { kind: 'detail' }>): Promise<void> {
    const s = this.d.store.getState(item.acId)
    if (s && !this.served().has(s.poiType)) {
      this.settleP0(item.acId, false)
      return
    }
    // Completed meanwhile by another path, and not due a refresh.
    if (s?.state === 'complete' && item.priority === 0) {
      this.settleP0(item.acId, true)
      return
    }
    this.activity = `fetching ${item.acId}`
    const raw = await this.d.client.getDetail(item.acId, this.abort.signal)
    if (!raw) {
      const gone = this.d.store.deletePoi(item.acId)
      if (gone) this.d.onRemoved([gone])
      this.settleP0(item.acId, false)
      return
    }
    const n = normalize(raw)
    if (!n || n.id !== item.acId) {
      const gone = this.d.store.deletePoi(item.acId)
      if (gone) this.d.onRemoved([gone])
      this.settleP0(item.acId, false)
      return
    }
    this.d.store.saveComplete(n, raw, this.now())
    this.d.onPoint(n.id, n.poiType, n.lat, n.lon)
    this.settleP0(item.acId, true)
    if (++this.savesSinceEvict >= EVICT_EVERY_SAVES) this.evictIfNeeded()
  }
}
