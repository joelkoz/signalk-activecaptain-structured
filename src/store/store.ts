// The local store: one SQLite file (node:sqlite) holding the complete raw
// records, the cell index and freshness data.
//
// Two query backends answer the same questions with identical results:
//   rtree — an R*Tree over complete points (when Node's SQLite has R*Tree);
//   index — a plain (lat, lon) index with a bounding-box query.

import { DatabaseSync, type StatementSync } from 'node:sqlite'
import { gunzipSync, gzipSync } from 'node:zlib'
import { statSync } from 'node:fs'

import type { AcDetail, Bbox, PoiType } from '../ac/types'
import type { NormalizedPoi } from '../ac/mapping'
import type { ListedPoi } from '../ac/client'
import { bboxAround, bboxCentre, cellId, haversine, splitAntimeridian, type Position } from './geo'

export type Backend = 'rtree' | 'index'

const SCHEMA_VERSION = '1'

export interface StoreOptions {
  /** Database file path, or ':memory:'. */
  path: string
  /** Tests: force the fallback backend. */
  forceBackend?: Backend
  log?: (msg: string) => void
}

export interface GeoQuery {
  position?: Position
  distance?: number
  bbox?: Bbox
  limit?: number
  types: readonly PoiType[]
}

export interface StoredPoi {
  acId: string
  poiType: PoiType
  lat: number
  lon: number
  fetchedAt: number
}

export interface CellRow {
  cellId: string
  listedAt: number | null
  lastError: string | null
  indexed: number
  complete: number
}

export interface IndexResult {
  /** Ids that need a detail fetch (new, or listed but never completed). */
  needDetail: string[]
  /** Complete ids whose list signature changed (refresh). */
  changed: string[]
  /** Complete ids gone from the list (deleted locally). */
  removed: string[]
}

const RTREE_DDL =
  'CREATE VIRTUAL TABLE IF NOT EXISTS poi_rtree USING rtree(id, min_lon, max_lon, min_lat, max_lat)'

/**
 * Creates the R*Tree table if this SQLite build has the module; a build
 * without it ("no such module: rtree") gets the index backend.
 */
export function detectBackend(exec: (sql: string) => void): Backend {
  try {
    exec(RTREE_DDL)
    return 'rtree'
  } catch (e) {
    if (/no such module/i.test(String((e as Error)?.message))) return 'index'
    throw e
  }
}

export function listSig(p: Pick<ListedPoi, 'name' | 'rating' | 'reviewCount'>): string {
  return `${p.name}|${p.rating}|${p.reviewCount}`
}

export class Store {
  readonly db: DatabaseSync
  readonly backend: Backend
  private readonly path: string
  private readonly stmts = new Map<string, StatementSync>()

  constructor(opts: StoreOptions) {
    this.path = opts.path
    this.db = new DatabaseSync(opts.path)
    this.db.exec('PRAGMA auto_vacuum = INCREMENTAL')
    if (opts.path !== ':memory:') this.db.exec('PRAGMA journal_mode = WAL')
    this.db.exec('PRAGMA synchronous = NORMAL')
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS poi (
        rid INTEGER PRIMARY KEY,
        ac_id TEXT NOT NULL UNIQUE,
        poi_type TEXT NOT NULL,
        name TEXT NOT NULL DEFAULT '',
        lat REAL NOT NULL,
        lon REAL NOT NULL,
        cell TEXT NOT NULL,
        list_sig TEXT,
        state TEXT NOT NULL DEFAULT 'indexed',
        stale INTEGER NOT NULL DEFAULT 0,
        raw BLOB,
        ac_modified TEXT,
        fetched_at INTEGER,
        last_served_at INTEGER
      );
      CREATE INDEX IF NOT EXISTS poi_cell ON poi(cell);
      CREATE INDEX IF NOT EXISTS poi_geo ON poi(lat, lon);
      CREATE TABLE IF NOT EXISTS cell (
        cell_id TEXT PRIMARY KEY,
        listed_at INTEGER,
        last_error TEXT
      );
      CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT);
    `)
    this.backend = this.chooseBackend(opts.forceBackend)
    const previous = this.getMeta('backend')
    if (this.backend === 'rtree' && previous !== 'rtree') this.rebuildRtree()
    this.setMeta('backend', this.backend)
    this.setMeta('schema', SCHEMA_VERSION)
    opts.log?.(`store backend: ${this.backend}`)
  }

  private chooseBackend(force?: Backend): Backend {
    if (force === 'index') return 'index'
    return detectBackend((sql) => this.db.exec(sql))
  }

  private rebuildRtree(): void {
    this.tx(() => {
      this.db.exec('DELETE FROM poi_rtree')
      this.db.exec(
        `INSERT INTO poi_rtree (id, min_lon, max_lon, min_lat, max_lat)
         SELECT rid, lon, lon, lat, lat FROM poi WHERE state = 'complete'`
      )
    })
  }

  private stmt(sql: string): StatementSync {
    let s = this.stmts.get(sql)
    if (!s) {
      s = this.db.prepare(sql)
      this.stmts.set(sql, s)
    }
    return s
  }

  tx<T>(fn: () => T): T {
    this.db.exec('BEGIN')
    try {
      const r = fn()
      this.db.exec('COMMIT')
      return r
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
  }

  close(): void {
    this.stmts.clear()
    this.db.close()
  }

  // ---- meta ----

  getMeta(k: string): string | undefined {
    const r = this.stmt('SELECT v FROM meta WHERE k = ?').get(k) as { v: string } | undefined
    return r?.v
  }

  setMeta(k: string, v: string): void {
    this.stmt('INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v').run(k, v)
  }

  // ---- cells ----

  getCell(id: string): CellRow | undefined {
    const r = this.stmt(
      `SELECT c.cell_id AS cellId, c.listed_at AS listedAt, c.last_error AS lastError,
              (SELECT COUNT(*) FROM poi p WHERE p.cell = c.cell_id) AS indexed,
              (SELECT COUNT(*) FROM poi p WHERE p.cell = c.cell_id AND p.state = 'complete') AS complete
       FROM cell c WHERE c.cell_id = ?`
    ).get(id) as CellRow | undefined
    return r ? { ...r } : undefined
  }

  /** Counts for many cells at once (cells never listed are absent). */
  getCells(ids: readonly string[]): CellRow[] {
    return ids.map((id) => this.getCell(id)).filter((c): c is CellRow => !!c)
  }

  setCellError(id: string, error: string | null): void {
    this.stmt(
      `INSERT INTO cell (cell_id, last_error) VALUES (?, ?)
       ON CONFLICT(cell_id) DO UPDATE SET last_error = excluded.last_error`
    ).run(id, error)
  }

  /**
   * Records a successful cell list: indexes new ids, flags changed ones,
   * deletes ids the list no longer returns.
   */
  indexCell(id: string, listed: readonly (ListedPoi & { poiType: PoiType })[], now: number): IndexResult {
    return this.tx(() => {
      const existing = new Map<string, { state: string; sig: string | null; stale: number }>()
      for (const r of this.stmt('SELECT ac_id, state, list_sig, stale FROM poi WHERE cell = ?').all(id) as {
        ac_id: string
        state: string
        list_sig: string | null
        stale: number
      }[]) {
        existing.set(r.ac_id, { state: r.state, sig: r.list_sig, stale: r.stale })
      }
      const result: IndexResult = { needDetail: [], changed: [], removed: [] }
      const listedIds = new Set<string>()
      for (const p of listed) {
        listedIds.add(p.id)
        const sig = listSig(p)
        const cur = existing.get(p.id)
        if (!cur) {
          this.stmt(
            `INSERT INTO poi (ac_id, poi_type, name, lat, lon, cell, list_sig, state)
             VALUES (?, ?, ?, ?, ?, ?, ?, 'indexed')
             ON CONFLICT(ac_id) DO UPDATE SET cell = excluded.cell, list_sig = excluded.list_sig`
          ).run(p.id, p.poiType, p.name, p.lat, p.lon, id, sig)
          result.needDetail.push(p.id)
          continue
        }
        if (cur.state !== 'complete') {
          result.needDetail.push(p.id)
          if (cur.sig !== sig) this.stmt('UPDATE poi SET list_sig = ? WHERE ac_id = ?').run(sig, p.id)
          continue
        }
        if (cur.sig === null) {
          // Completed before it was ever listed (a P0 fetch): nothing changed.
          this.stmt('UPDATE poi SET list_sig = ? WHERE ac_id = ?').run(sig, p.id)
          continue
        }
        if (cur.sig !== sig || cur.stale) {
          this.stmt('UPDATE poi SET list_sig = ?, stale = 1 WHERE ac_id = ?').run(sig, p.id)
          result.changed.push(p.id)
        }
      }
      for (const [acId, cur] of existing) {
        if (listedIds.has(acId)) continue
        this.deletePoiTx(acId)
        if (cur.state === 'complete') result.removed.push(acId)
      }
      this.stmt(
        `INSERT INTO cell (cell_id, listed_at, last_error) VALUES (?, ?, NULL)
         ON CONFLICT(cell_id) DO UPDATE SET listed_at = excluded.listed_at, last_error = NULL`
      ).run(id, now)
      return result
    })
  }

  // ---- points ----

  saveComplete(n: NormalizedPoi, raw: AcDetail, fetchedAt: number): void {
    const blob = gzipSync(JSON.stringify(raw))
    const cell = cellId(n.lat, n.lon)
    const modified = typeof n.values.lastModified === 'string' ? n.values.lastModified : null
    this.tx(() => {
      this.stmt(
        `INSERT INTO poi (ac_id, poi_type, name, lat, lon, cell, state, stale, raw, ac_modified, fetched_at)
         VALUES (?, ?, ?, ?, ?, ?, 'complete', 0, ?, ?, ?)
         ON CONFLICT(ac_id) DO UPDATE SET
           poi_type = excluded.poi_type, name = excluded.name, lat = excluded.lat, lon = excluded.lon,
           cell = excluded.cell, state = 'complete', stale = 0, raw = excluded.raw,
           ac_modified = excluded.ac_modified, fetched_at = excluded.fetched_at`
      ).run(n.id, n.poiType, n.name, n.lat, n.lon, cell, blob, modified, fetchedAt)
      if (this.backend === 'rtree') {
        const r = this.stmt('SELECT rid FROM poi WHERE ac_id = ?').get(n.id) as { rid: number }
        this.stmt(
          `INSERT OR REPLACE INTO poi_rtree (id, min_lon, max_lon, min_lat, max_lat) VALUES (?, ?, ?, ?, ?)`
        ).run(r.rid, n.lon, n.lon, n.lat, n.lat)
      }
    })
  }

  private deletePoiTx(acId: string): void {
    if (this.backend === 'rtree') {
      this.stmt('DELETE FROM poi_rtree WHERE id = (SELECT rid FROM poi WHERE ac_id = ?)').run(acId)
    }
    this.stmt('DELETE FROM poi WHERE ac_id = ?').run(acId)
  }

  /** Deletes a point; returns true when it was complete (served). */
  deletePoi(acId: string): boolean {
    return this.tx(() => {
      const r = this.stmt('SELECT state FROM poi WHERE ac_id = ?').get(acId) as { state: string } | undefined
      if (!r) return false
      this.deletePoiTx(acId)
      return r.state === 'complete'
    })
  }

  getState(acId: string): { state: string; poiType: PoiType; cell: string; stale: number } | undefined {
    const r = this.stmt('SELECT state, poi_type, cell, stale FROM poi WHERE ac_id = ?').get(acId) as
      | { state: string; poi_type: PoiType; cell: string; stale: number }
      | undefined
    return r ? { state: r.state, poiType: r.poi_type, cell: r.cell, stale: r.stale } : undefined
  }

  /** The raw record of a complete point. */
  getRaw(acId: string): { raw: AcDetail; fetchedAt: number } | undefined {
    const r = this.stmt(`SELECT raw, fetched_at FROM poi WHERE ac_id = ? AND state = 'complete'`).get(acId) as
      | { raw: Uint8Array; fetched_at: number }
      | undefined
    if (!r) return undefined
    return { raw: decodeRaw(r.raw), fetchedAt: r.fetched_at }
  }

  /** Ids in a cell that need a detail fetch or a refresh. */
  workForCell(
    id: string,
    maxAgeMs: number,
    now: number
  ): { needDetail: string[]; refresh: string[] } {
    const rows = this.stmt('SELECT ac_id, state, stale, fetched_at FROM poi WHERE cell = ?').all(id) as {
      ac_id: string
      state: string
      stale: number
      fetched_at: number | null
    }[]
    const needDetail: string[] = []
    const refresh: string[] = []
    for (const r of rows) {
      if (r.state !== 'complete') needDetail.push(r.ac_id)
      else if (r.stale || (r.fetched_at ?? 0) < now - maxAgeMs) refresh.push(r.ac_id)
    }
    return { needDetail, refresh }
  }

  /** Every id in a cell with its type and position (for queue ordering). */
  pointsInCell(id: string): { acId: string; poiType: PoiType; lat: number; lon: number; state: string }[] {
    return (
      this.stmt('SELECT ac_id, poi_type, lat, lon, state FROM poi WHERE cell = ?').all(id) as {
        ac_id: string
        poi_type: PoiType
        lat: number
        lon: number
        state: string
      }[]
    ).map((r) => ({ acId: r.ac_id, poiType: r.poi_type, lat: r.lat, lon: r.lon, state: r.state }))
  }

  /** Mark points as served now (for least-recently-served eviction). */
  markServed(acIds: readonly string[], now: number): void {
    if (!acIds.length) return
    this.tx(() => {
      const s = this.stmt('UPDATE poi SET last_served_at = ? WHERE ac_id = ?')
      for (const id of acIds) s.run(now, id)
    })
  }

  // ---- queries (one layer, two candidate strategies) ----

  private candidates(boxes: readonly Bbox[], types: readonly PoiType[]): StoredPoi[] {
    if (!types.length) return []
    const typeList = types.map(() => '?').join(',')
    const out: StoredPoi[] = []
    for (const b of boxes) {
      const sql =
        this.backend === 'rtree'
          ? `SELECT p.ac_id, p.poi_type, p.lat, p.lon, p.fetched_at FROM poi_rtree r
             JOIN poi p ON p.rid = r.id
             WHERE r.min_lon >= ? AND r.max_lon <= ? AND r.min_lat >= ? AND r.max_lat <= ?
               AND p.state = 'complete' AND p.poi_type IN (${typeList})`
          : `SELECT ac_id, poi_type, lat, lon, fetched_at FROM poi
             WHERE lon >= ? AND lon <= ? AND lat >= ? AND lat <= ?
               AND state = 'complete' AND poi_type IN (${typeList})`
      const rows = this.stmt(sql).all(b.west, b.east, b.south, b.north, ...types) as {
        ac_id: string
        poi_type: PoiType
        lat: number
        lon: number
        fetched_at: number
      }[]
      for (const r of rows) {
        out.push({ acId: r.ac_id, poiType: r.poi_type, lat: r.lat, lon: r.lon, fetchedAt: r.fetched_at })
      }
    }
    return out
  }

  /**
   * Answers a positioned query from complete points of the given types.
   * Returns undefined when the query has no geo part (the provider rejects
   * those).
   */
  query(q: GeoQuery): StoredPoi[] | undefined {
    let rows: StoredPoi[]
    let centre: Position | undefined
    if (q.position && typeof q.distance === 'number') {
      const p = q.position
      const d = q.distance
      rows = this.candidates(splitAntimeridian(bboxAround(p, d)), q.types).filter(
        (r) => haversine(p.latitude, p.longitude, r.lat, r.lon) <= d
      )
      centre = p
    } else if (q.bbox) {
      rows = this.candidates(splitAntimeridian(q.bbox), q.types)
      centre = q.position ?? bboxCentre(q.bbox)
    } else {
      return undefined
    }
    // Identical ordering on both backends: by distance from the centre, then id.
    if (typeof q.limit === 'number' && centre) {
      const c = centre
      const dist = new Map(rows.map((r) => [r.acId, haversine(c.latitude, c.longitude, r.lat, r.lon)]))
      rows.sort((a, b) => dist.get(a.acId)! - dist.get(b.acId)! || cmpId(a.acId, b.acId))
      return rows.slice(0, Math.max(0, Math.floor(q.limit)))
    }
    return rows.sort((a, b) => cmpId(a.acId, b.acId))
  }

  // ---- stats, eviction ----

  countsByType(): Record<string, number> {
    const out: Record<string, number> = {}
    for (const r of this.stmt(
      `SELECT poi_type, COUNT(*) AS n FROM poi WHERE state = 'complete' GROUP BY poi_type`
    ).all() as { poi_type: string; n: number }[]) {
      out[r.poi_type] = r.n
    }
    return out
  }

  counts(): { indexed: number; complete: number } {
    const r = this.stmt(
      `SELECT COUNT(*) AS indexed, SUM(state = 'complete') AS complete FROM poi`
    ).get() as { indexed: number; complete: number | null }
    return { indexed: r.indexed, complete: r.complete ?? 0 }
  }

  /** Bytes in use (pages minus free pages). */
  usedBytes(): number {
    const pc = (this.db.prepare('PRAGMA page_count').get() as { page_count: number }).page_count
    const fc = (this.db.prepare('PRAGMA freelist_count').get() as { freelist_count: number }).freelist_count
    const ps = (this.db.prepare('PRAGMA page_size').get() as { page_size: number }).page_size
    return (pc - fc) * ps
  }

  /** File size on disk (main file + WAL). */
  fileBytes(): number {
    if (this.path === ':memory:') return this.usedBytes()
    let n = 0
    for (const f of [this.path, `${this.path}-wal`]) {
      try {
        n += statSync(f).size
      } catch {
        // absent
      }
    }
    return n
  }

  /**
   * Over the cap, evicts complete points outside the selected cells, least
   * recently served first. Returns the evicted ids.
   */
  evict(capBytes: number, selectedCells: ReadonlySet<string>): string[] {
    const evicted: string[] = []
    let guard = 0
    while (this.usedBytes() > capBytes && guard++ < 1000) {
      const rows = this.stmt(
        `SELECT ac_id, cell FROM poi WHERE state = 'complete'
         ORDER BY COALESCE(last_served_at, 0), fetched_at LIMIT 2000`
      ).all() as { ac_id: string; cell: string }[]
      const victims = rows.filter((r) => !selectedCells.has(r.cell)).slice(0, 500)
      if (!victims.length) break
      this.tx(() => {
        for (const v of victims) this.deletePoiTx(v.ac_id)
      })
      evicted.push(...victims.map((v) => v.ac_id))
      this.db.exec('PRAGMA incremental_vacuum')
    }
    return evicted
  }

  /** Deletes everything outside the selected cells. Returns deleted complete ids. */
  clearViewed(selectedCells: ReadonlySet<string>): string[] {
    const removed: string[] = []
    this.tx(() => {
      const rows = this.stmt('SELECT ac_id, cell, state FROM poi').all() as {
        ac_id: string
        cell: string
        state: string
      }[]
      for (const r of rows) {
        if (selectedCells.has(r.cell)) continue
        this.deletePoiTx(r.ac_id)
        if (r.state === 'complete') removed.push(r.ac_id)
      }
      const cells = this.stmt('SELECT cell_id FROM cell').all() as { cell_id: string }[]
      for (const c of cells) {
        if (!selectedCells.has(c.cell_id)) this.stmt('DELETE FROM cell WHERE cell_id = ?').run(c.cell_id)
      }
    })
    this.db.exec('PRAGMA incremental_vacuum')
    return removed
  }
}

function decodeRaw(b: Uint8Array): AcDetail {
  return JSON.parse(gunzipSync(b).toString('utf8')) as AcDetail
}

function cmpId(a: string, b: string): number {
  return a.length - b.length || (a < b ? -1 : a > b ? 1 : 0)
}
