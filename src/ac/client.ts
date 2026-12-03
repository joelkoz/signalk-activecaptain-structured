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

  private async request(path: string, init: RequestInit): Promise<Response | undefined> {
    await this.opts.limiter.acquire()
    this.requests++
    let res: Response
    try {
      res = await this.fetchFn(`${this.base}${path}`, {
        ...init,
        headers: {
          Accept: 'application/json',
          'User-Agent': this.opts.userAgent,
          ...(init.body ? { 'Content-Type': 'application/json' } : {})
        },
        signal: AbortSignal.timeout(TIMEOUT_MS)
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
    return res
  }

  /** One raw bbox list call. */
  async listBbox(b: Bbox, zoomLevel = LIST_ZOOM): Promise<AcListEntry[]> {
    const res = await this.request('/community/api/v1/points-of-interest/bbox', {
      method: 'POST',
      body: JSON.stringify({ north: b.north, west: b.west, south: b.south, east: b.east, zoomLevel })
    })
    if (!res) return []
    const body = (await res.json()) as { pointsOfInterest?: unknown }
    return Array.isArray(body?.pointsOfInterest) ? (body.pointsOfInterest as AcListEntry[]) : []
  }

  /**
   * Every point in a cell. Listed at zoom 17; a cluster entry (`poiCount > 1`)
   * is split by re-listing a small box around it at a higher zoom (zoom 18+
   * caps a list at 200 entries, so a whole cell cannot be listed there).
   */
  async listCell(cell: Bbox): Promise<ListedPoi[]> {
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
      return clusters
    }
    let clusters = take(await this.listBbox(cell, LIST_ZOOM))
    let zoom = LIST_ZOOM + 1
    let half = CLUSTER_HALF_DEG
    while (clusters.length && zoom <= MAX_ZOOM) {
      const next: AcListEntry[] = []
      for (const c of clusters) {
        const { latitude: lat, longitude: lon } = c.mapLocation
        const box = { south: lat - half, north: lat + half, west: lon - half, east: lon + half }
        next.push(...take(await this.listBbox(box, zoom)))
      }
      clusters = next
      zoom++
      half /= 2
    }
    return [...found.values()]
  }

  /** The full record, or undefined when ActiveCaptain no longer has it (404). */
  async getDetail(acId: string): Promise<AcDetail | undefined> {
    const res = await this.request(
      `/community/api/v1/points-of-interest/${encodeURIComponent(acId)}/summary`,
      { method: 'GET' }
    )
    if (!res) return undefined
    const body = (await res.json()) as AcDetail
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
