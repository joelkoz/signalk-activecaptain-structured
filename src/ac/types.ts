// ActiveCaptain community API shapes (only the members this plugin reads).

export const POI_TYPES = [
  'Marina',
  'Anchorage',
  'Business',
  'Bridge',
  'Hazard',
  'Inlet',
  'BoatRamp',
  'Ferry',
  'Dam',
  'Lock'
] as const

export type PoiType = (typeof POI_TYPES)[number]

export function isPoiType(v: unknown): v is PoiType {
  return typeof v === 'string' && (POI_TYPES as readonly string[]).includes(v)
}

export interface AcLatLon {
  latitude: number
  longitude: number
}

/** One entry of the bbox list. `poiCount > 1` marks a cluster. */
export interface AcListEntry {
  id: string
  mapLocation: AcLatLon
  name?: string
  poiType: string
  reviewSummary?: { averageRating?: number; numberOfReviews?: number }
  poiCount?: number
}

export interface AcNote {
  field?: string
  value?: string
}

/** A detail record section: scalar members plus optional notes. */
export type AcSection = Record<string, unknown> & {
  dateLastModified?: string
  notes?: AcNote[]
}

/** The `/summary` detail record. */
export interface AcDetail {
  pointOfInterest: AcSection & {
    id: number | string
    name?: string
    poiType: string
    mapLocation: AcLatLon
  }
  [section: string]: unknown
}

export interface Bbox {
  west: number
  south: number
  east: number
  north: number
}
