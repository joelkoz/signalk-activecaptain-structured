// Geometry helpers: distances, the 1° cell grid, query boxes.

import type { Bbox } from '../ac/types'

const EARTH_RADIUS_M = 6_371_008.8
const M_PER_DEG_LAT = 111_320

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
  const dLat = distance / M_PER_DEG_LAT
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

const CELL_RE = /^(-?\d{1,2})_(-?\d{1,3})$/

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
