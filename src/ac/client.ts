// The ONLY module that talks to ActiveCaptain.

import type { RateLimiter } from '../engine/rate'
import { isValidPosition } from './mapping'
import type { AcDetail, AcListEntry, Bbox } from './types'

export const AC_BASE_URL = 'https://activecaptain.garmin.com'

/** List zoom that returns every point unclustered except dense spots. */
const LIST_ZOOM = 17
/** Highest zoom tried when splitting a cluster. */
const MAX_ZOOM = 20
/** Half-size, in degrees, of the box re-listed around a cluster at zoom 18. */
const CLUSTER_HALF_DEG = 0.004

const TIMEOUT_MS = 20_000

/** A response the engine should retry later (429, 5xx). */
export class AcHttpError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message)
    this.name = 'AcHttpError'
  }
}

/** The network is unreachable or timed out: the engine goes offline. */
export class AcNetworkError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'AcNetworkError'
  }
}

export interface AcClientOptions {
  userAgent: string
  limiter: RateLimiter
  fetch?: typeof fetch
  baseUrl?: string
}

export interface CellList {
  points: ListedPoi[]
  /**
   * Boxes around clusters still unsplit at the highest zoom. Points stored
   * inside them were not seen, but are not gone either.
   */
  unresolved: Bbox[]
}

export interface ListedPoi {
  id: string
  poiType: string
  name: string
  lat: number
  lon: number
  rating: number
  reviewCount: number
}

function inBox(lat: number, lon: number, b: Bbox): boolean {
  return lat >= b.south && lat < b.north && lon >= b.west && lon < b.east
}

export class AcClient {
  private readonly fetchFn: typeof fetch
  private readonly base: string
  /** Total requests sent (for status). */
  requests = 0

  constructor(private readonly opts: AcClientOptions) {
    this.fetchFn = opts.fetch ?? fetch
    this.base = opts.baseUrl ?? AC_BASE_URL
  }

  /**
   * Sends one request and reads its JSON body. Returns undefined for a 404.
   * `signal` aborts the wait for a turn and the request (plugin stop).
   */
  private async request(path: string, init: RequestInit, signal?: AbortSignal): Promise<unknown> {
    await this.opts.limiter.acquire(signal)
    this.requests++
    const timeout = AbortSignal.timeout(TIMEOUT_MS)
    let res: Response
    try {
      res = await this.fetchFn(`${this.base}${path}`, {
        ...init,
        headers: {
          Accept: 'application/json',
          'User-Agent': this.opts.userAgent,
          ...(init.body ? { 'Content-Type': 'application/json' } : {})
        },
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout
      })
    } catch (e) {
      throw new AcNetworkError(e instanceof Error ? e.message : String(e))
    }
    if (res.status === 429 || res.status >= 500) {
      this.opts.limiter.penalize()
      throw new AcHttpError(res.status, `ActiveCaptain ${res.status} for ${path}`)
    }
    this.opts.limiter.reward()
    if (res.status === 404) return undefined
    if (!res.ok) throw new AcHttpError(res.status, `ActiveCaptain ${res.status} for ${path}`)
    try {
      return await res.json()
    } catch (e) {
      // A body that broke off mid-read is a network problem; one that is not
      // JSON (an HTML error page) is a bad response worth retrying later.
      if (e instanceof SyntaxError) throw new AcHttpError(502, `ActiveCaptain sent a non-JSON body for ${path}`)
      throw new AcNetworkError(e instanceof Error ? e.message : String(e))
    }
  }

  /**
   * One raw bbox list call. Anything but a list is an error, never "no
   * points": an empty answer would delete the cell's stored points.
   */
  async listBbox(b: Bbox, zoomLevel = LIST_ZOOM, signal?: AbortSignal): Promise<AcListEntry[]> {
    const path = '/community/api/v1/points-of-interest/bbox'
    const body = (await this.request(
      path,
      {
        method: 'POST',
        body: JSON.stringify({ north: b.north, west: b.west, south: b.south, east: b.east, zoomLevel })
      },
      signal
    )) as { pointsOfInterest?: unknown } | undefined
    if (body === undefined) throw new AcHttpError(404, `ActiveCaptain list endpoint not found (${path})`)
    if (!Array.isArray(body?.pointsOfInterest)) throw new AcHttpError(502, 'ActiveCaptain list response has no points')
    return body.pointsOfInterest as AcListEntry[]
  }

  /**
   * Every point in a cell. Listed at zoom 17; a cluster entry (`poiCount > 1`)
   * is split by re-listing a small box around it at a higher zoom (zoom 18+
   * caps a list at 200 entries, so a whole cell cannot be listed there).
   * `onProgress` gets the number of points found so far after each request.
   */
  async listCell(cell: Bbox, signal?: AbortSignal, onProgress?: (found: number) => void): Promise<CellList> {
    const found = new Map<string, ListedPoi>()
    const take = (entries: AcListEntry[]) => {
      const clusters: AcListEntry[] = []
      for (const e of entries) {
        if ((e.poiCount ?? 1) > 1) {
          clusters.push(e)
          continue
        }
        const p = toListed(e)
        if (p && inBox(p.lat, p.lon, cell)) found.set(p.id, p)
      }
      onProgress?.(found.size)
      return clusters
    }
    let clusters = take(await this.listBbox(cell, LIST_ZOOM, signal))
    let zoom = LIST_ZOOM + 1
    let half = CLUSTER_HALF_DEG
    while (clusters.length && zoom <= MAX_ZOOM) {
      const next: AcListEntry[] = []
      for (const c of clusters) {
        const { latitude: lat, longitude: lon } = c.mapLocation
        const box = { south: lat - half, north: lat + half, west: lon - half, east: lon + half }
        next.push(...take(await this.listBbox(box, zoom, signal)))
      }
      clusters = next
      zoom++
      half /= 2
    }
    // Clusters left at the highest zoom (points at the same spot): their
    // members could not be listed, so callers must not treat them as gone.
    // The kept box is the zoom-18 size, wider than needed on purpose.
    const unresolved = clusters.map((c) => {
      const { latitude: lat, longitude: lon } = c.mapLocation
      const h = CLUSTER_HALF_DEG
      return { south: lat - h, north: lat + h, west: lon - h, east: lon + h }
    })
    return { points: [...found.values()], unresolved }
  }

  /** The full record, or undefined when ActiveCaptain no longer has it (404). */
  async getDetail(acId: string, signal?: AbortSignal): Promise<AcDetail | undefined> {
    const body = (await this.request(
      `/community/api/v1/points-of-interest/${encodeURIComponent(acId)}/summary`,
      { method: 'GET' },
      signal
    )) as AcDetail | undefined
    if (body === undefined) return undefined
    if (!body || typeof body !== 'object' || !body.pointOfInterest) {
      throw new AcHttpError(502, `ActiveCaptain returned no record for ${acId}`)
    }
    return body
  }
}

function toListed(e: AcListEntry): ListedPoi | undefined {
  const id = String(e?.id ?? '')
  if (!/^\d{1,20}$/.test(id)) return undefined
  const lat = e.mapLocation?.latitude
  const lon = e.mapLocation?.longitude
  if (!isValidPosition(lat, lon)) return undefined
  return {
    id,
    poiType: String(e.poiType ?? ''),
    name: typeof e.name === 'string' ? e.name : '',
    lat,
    lon,
    rating: e.reviewSummary?.averageRating ?? 0,
    reviewCount: e.reviewSummary?.numberOfReviews ?? 0
  }
}
