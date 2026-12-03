// Geometry helpers: distances, the 1° cell grid, query boxes.

import type { Bbox } from '../ac/types'

const EARTH_RADIUS_M = 6_371_008.8
/** Metres per degree of latitude on the haversine sphere. */
const M_PER_DEG_LAT = (EARTH_RADIUS_M * Math.PI) / 180
/** The prefilter box is padded so no point within the radius falls outside it. */
const BOX_PAD = 1.01

export interface Position {
  latitude: number
  longitude: number
}

export function haversine(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = Math.PI / 180
  const dLat = (lat2 - lat1) * toRad
  const dLon = (lon2 - lon1) * toRad
  const a =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLon / 2) ** 2
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(a)))
}

/** Normalises a longitude into [-180, 180). */
export function wrapLon(lon: number): number {
  const w = ((((lon + 180) % 360) + 360) % 360) - 180
  return w
}

/** A box around a position covering `distance` metres (clamped at the poles). */
export function bboxAround(p: Position, distance: number): Bbox {
  const dLat = (distance / M_PER_DEG_LAT) * BOX_PAD
  const south = Math.max(-90, p.latitude - dLat)
  const north = Math.min(90, p.latitude + dLat)
  const maxAbsLat = Math.max(Math.abs(south), Math.abs(north))
  const cos = Math.cos((Math.min(89.9, maxAbsLat) * Math.PI) / 180)
  const dLon = Math.min(180, dLat / cos)
  if (dLon >= 180) return { west: -180, east: 180, south, north }
  return { west: wrapLon(p.longitude - dLon), east: wrapLon(p.longitude + dLon), south, north }
}

/** A box crossing the antimeridian (west > east) becomes two boxes. */
export function splitAntimeridian(b: Bbox): Bbox[] {
  if (b.west <= b.east) return [b]
  return [
    { west: b.west, east: 180, south: b.south, north: b.north },
    { west: -180, east: b.east, south: b.south, north: b.north }
  ]
}

export function bboxCentre(b: Bbox): Position {
  const east = b.west <= b.east ? b.east : b.east + 360
  return { latitude: (b.south + b.north) / 2, longitude: wrapLon((b.west + east) / 2) }
}

// ---- 1° cells, named by their south-west corner: "38_-77" ----

export function cellId(lat: number, lon: number): string {
  const la = Math.min(89, Math.floor(lat))
  const lo = Math.min(179, Math.floor(wrapLon(lon)))
  return `${la}_${lo}`
}

/** Canonical form only (no leading zeros, no -0), so each cell has one id. */
const CELL_RE = /^(0|-?[1-9]\d?)_(0|-?[1-9]\d{0,2})$/

export function isCellId(id: unknown): id is string {
  if (typeof id !== 'string') return false
  const m = CELL_RE.exec(id)
  if (!m) return false
  const la = Number(m[1])
  const lo = Number(m[2])
  return la >= -90 && la <= 89 && lo >= -180 && lo <= 179
}

export function cellBbox(id: string): Bbox {
  const m = CELL_RE.exec(id)
  if (!m) throw new Error(`bad cell id ${id}`)
  const south = Number(m[1])
  const west = Number(m[2])
  return { south, west, north: south + 1, east: west + 1 }
}

export function cellCentre(id: string): Position {
  const b = cellBbox(id)
  return { latitude: b.south + 0.5, longitude: b.west + 0.5 }
}

/** Cells touching a box (antimeridian-aware). Capped to protect the queue. */
export function cellsForBbox(b: Bbox, max = 64): string[] {
  const out: string[] = []
  for (const part of splitAntimeridian(b)) {
    const s = Math.max(-90, Math.floor(part.south))
    const n = Math.min(89, Math.floor(Math.min(part.north, 89.999999)))
    const w = Math.max(-180, Math.floor(part.west))
    const e = Math.min(179, Math.floor(Math.min(part.east, 179.999999)))
    for (let la = s; la <= n; la++) {
      for (let lo = w; lo <= e; lo++) {
        out.push(`${la}_${lo}`)
        if (out.length >= max) return out
      }
    }
  }
  return out
}

/** Does the open range [lo, hi) of a 1° cell overlap [min, max]? A cell that only touches max does not. */
function overlaps(start: number, min: number, max: number): boolean {
  if (min === max) return start <= min && min < start + 1
  return start < max && start + 1 > min
}

function intersects(la: number, lo: number, area: Bbox): boolean {
  if (!overlaps(la, area.south, area.north)) return false
  return splitAntimeridian(area).some((b) => overlaps(lo, b.west, b.east))
}

/**
 * The `max` cells of an area nearest a position. An area of up to 400 cells
 * (every chart-plotter view) is sorted exactly; a bigger one is walked
 * outward from the position's cell, so it never enumerates far corners.
 */
export function nearestCells(area: Bbox, centre: Position, max: number): string[] {
  const dist = (id: string) => {
    const [la, lo] = id.split('_').map(Number)
    return haversine(centre.latitude, centre.longitude, la + 0.5, lo + 0.5)
  }
  const byDistance = (ids: Iterable<string>) =>
    [...ids]
      .map((id) => ({ id, d: dist(id) }))
      .sort((a, b) => a.d - b.d)
      .slice(0, max)
      .map((x) => x.id)

  const all = cellsForBbox(area, 401).filter((id) => {
    const [la, lo] = id.split('_').map(Number)
    return intersects(la, lo, area)
  })
  if (all.length <= 400) return byDistance(all)

  const [cla, clo] = cellId(centre.latitude, centre.longitude).split('_').map(Number)
  const found = new Set<string>()
  let extra = 1 // one more ring after `max` is reached: a diagonal is farther than the next ring's sides
  for (let r = 0; r <= 180; r++) {
    for (const [dla, dlo] of ring(r)) {
      const la = cla + dla
      if (la < -90 || la > 89) continue
      const lo = Math.floor(wrapLon(clo + dlo))
      if (intersects(la, lo, area)) found.add(`${la}_${lo}`)
    }
    if (found.size >= max && extra-- <= 0) break
  }
  return byDistance(found)
}

/** The offsets on the perimeter of the square ring at Chebyshev distance r. */
function* ring(r: number): Generator<[number, number]> {
  if (r === 0) {
    yield [0, 0]
    return
  }
  for (let d = -r; d <= r; d++) {
    yield [-r, d]
    yield [r, d]
  }
  for (let d = -r + 1; d <= r - 1; d++) {
    yield [d, -r]
    yield [d, r]
  }
}
