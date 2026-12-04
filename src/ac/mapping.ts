// ActiveCaptain detail record → normalised values → waypoints and templates.
//
// The store keeps the raw record; everything here is a pure function so
// curation (which fields a template carries) is a serve-time projection.

import { createHash } from 'node:crypto'

import { FIELDS, type FieldDef } from './fields'
import { buildViews, type TemplateViews } from './views'
import { POI_TYPES, isPoiType, type AcDetail, type AcNote, type AcSection, type PoiType } from './types'

export const TEMPLATE_NAMESPACE = 'actcapt'
/** `$source` on templates (RFC #3407 example; the template manager sets it too). */
export const TEMPLATE_SOURCE = 'signalk-activecaptain-structured'

/** Sections that are never read (member writing, advertising, photos). */
const IGNORED_SECTIONS = new Set(['featuredReview', 'businessProgram', 'businessPhotos'])

const TYPE_LABEL: Record<PoiType, string> = {
  Marina: 'Marina',
  Anchorage: 'Anchorage',
  Business: 'Business',
  Bridge: 'Bridge',
  Hazard: 'Hazard',
  Inlet: 'Inlet',
  BoatRamp: 'Boat ramp',
  Ferry: 'Ferry',
  Dam: 'Dam',
  Lock: 'Lock'
}

/** Fields shown in compact displays, when switched on (RFC `summary`). */
export const SUMMARY: Partial<Record<PoiType, string[]>> = {
  Marina: ['rating', 'fuelDiesel', 'dockMaxLoa', 'navApproachDepth', 'vhfChannel'],
  Anchorage: ['rating', 'navApproachDepth', 'navTideRange'],
  Business: ['rating', 'phone'],
  Bridge: ['navBridgeClearance', 'navFixedBridge', 'vhfChannel'],
  Lock: ['vhfChannel', 'phone']
}

export function typeLabel(t: PoiType): string {
  return TYPE_LABEL[t]
}

/** `Marina` → `marina`; also FSK's built-in POI icon id. */
export function typeSlug(t: PoiType): string {
  return t.toLowerCase()
}

export function templateId(t: PoiType): string {
  return `${TEMPLATE_NAMESPACE}:${typeSlug(t)}`
}

/** Namespace hashed with the ActiveCaptain id; never change it (ids would change). */
const ID_NAMESPACE = 'signalk-activecaptain-structured:poi:'

/** Signal K's id pattern for resource `href`s (notes, course, route points). */
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

/**
 * The waypoint id of an ActiveCaptain point: a UUID v4-shaped hash of the
 * ActiveCaptain id. The same point gets the same id on every server, after
 * every restart and reinstall. Signal K only accepts UUID v4 ids in `href`s,
 * so this is v4-shaped (version 4, variant 10xx) rather than a real v5.
 */
export function waypointId(acId: string | number): string {
  const b = createHash('sha256').update(`${ID_NAMESPACE}${acId}`).digest().subarray(0, 16)
  b[6] = (b[6] & 0x0f) | 0x40
  b[8] = (b[8] & 0x3f) | 0x80
  const h = b.toString('hex')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}

export function acUrl(acId: string | number): string {
  return `https://activecaptain.garmin.com/en-US/pois/${acId}`
}

export type FieldValue = string | number | boolean

export interface NormalizedPoi {
  id: string
  poiType: PoiType
  name: string
  lat: number
  lon: number
  description?: string
  /** Every curatable field the record carries, keyed by field key. */
  values: Record<string, FieldValue>
}

// ---- value readers ----

const YNN = new Set(['Yes', 'No', 'Nearby'])

const LENGTH_FACTORS: Record<string, number> = { Meter: 1, Foot: 0.3048, Feet: 0.3048 }

function round(v: number, places: number): number {
  const f = 10 ** places
  return Math.round(v * f) / f
}

/** ActiveCaptain dates carry no zone; they are UTC. */
export function toRfc3339(v: unknown): string | undefined {
  if (typeof v !== 'string' || !v.trim()) return undefined
  const s = /[zZ]|[+-]\d\d:?\d\d$/.test(v) ? v : `${v}Z`
  const t = Date.parse(s)
  if (Number.isNaN(t)) return undefined
  return new Date(t).toISOString()
}

function humanize(field: string): string {
  const words = field.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/**
 * Joins a section's notes into one text. The prefix naming a note's subject
 * is dropped when it only repeats the section (`Fuel` in fuel notes) or is
 * the generic `PoiNotes`.
 */
export function joinNotes(notes: unknown, acSection: string): string | undefined {
  if (!Array.isArray(notes)) return undefined
  const parts: string[] = []
  for (const n of notes as AcNote[]) {
    if (!n || typeof n.value !== 'string') continue
    const text = n.value.replace(/\r\n?/g, '\n').trim()
    if (!text) continue
    const field = typeof n.field === 'string' ? n.field : ''
    const generic =
      !field || field === 'PoiNotes' || field.toLowerCase() === acSection.toLowerCase()
    parts.push(generic ? text : `${humanize(field)}: ${text}`)
  }
  return parts.length ? parts.join('\n\n') : undefined
}

function readField(def: FieldDef, section: AcSection, acId: string): FieldValue | undefined {
  const raw = section[def.acField]
  switch (def.kind) {
    case 'ynn':
      return typeof raw === 'string' && YNN.has(raw) ? raw : undefined
    case 'length': {
      if (typeof raw !== 'number' || !(raw > 0)) return undefined
      const unit = typeof section.distanceUnit === 'string' ? section.distanceUnit : 'Meter'
      const factor = LENGTH_FACTORS[unit]
      return factor ? round(raw * factor, 3) : undefined
    }
    case 'count':
      return typeof raw === 'number' && Number.isInteger(raw) && raw > 0 ? raw : undefined
    case 'price':
      return typeof raw === 'number' && raw > 0 ? round(raw, 2) : undefined
    case 'rating':
      // A rating without reviews is not a rating.
      return typeof raw === 'number' &&
        typeof section.numberOfReviews === 'number' &&
        section.numberOfReviews > 0
        ? round(raw, 1)
        : undefined
    case 'text': {
      if (typeof raw !== 'string') return undefined
      // A bare CR is a line break in Markdown too (seen in addresses).
      const v = raw.replace(/\r\n?/g, '\n').trim()
      if (!v) return undefined
      if (def.key.endsWith('Currency') && v.toUpperCase() === 'UNK') return undefined
      return v
    }
    case 'label':
      return typeof raw === 'string' && raw.trim() && raw !== 'Unknown' ? raw.trim() : undefined
    case 'notes':
      return joinNotes(raw, def.acSection)
    case 'flag':
      // ActiveCaptain defaults these to false, so only `true` says anything.
      return raw === true ? true : undefined
    case 'date':
      return toRfc3339(raw)
    case 'url': {
      if (def.acField === 'id') return acUrl(acId)
      if (typeof raw !== 'string') return undefined
      const v = raw.trim()
      if (!v || /\s/.test(v)) return undefined
      // Community-edited: only web links, never another scheme (javascript:).
      // A bare host (with or without :port) gets https://.
      if (/^https?:\/\//i.test(v)) return v
      if (/^[a-z][a-z0-9+.-]*:(?!\d)/i.test(v)) return undefined
      return `https://${v}`
    }
  }
}

function asSection(v: unknown): AcSection | undefined {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as AcSection) : undefined
}

/** Newest `dateLastModified` across the record's sections. */
function newestModified(raw: AcDetail): string | undefined {
  let best: string | undefined
  let bestT = -Infinity
  for (const [name, v] of Object.entries(raw)) {
    if (IGNORED_SECTIONS.has(name)) continue
    const iso = toRfc3339(asSection(v)?.dateLastModified)
    if (!iso) continue
    const t = Date.parse(iso)
    if (t > bestT) {
      bestT = t
      best = iso
    }
  }
  return best
}

export function isValidPosition(lat: unknown, lon: unknown): boolean {
  return (
    typeof lat === 'number' &&
    typeof lon === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    Math.abs(lat) <= 90 &&
    Math.abs(lon) <= 180 &&
    !(lat === 0 && lon === 0)
  )
}

/** Reads a detail record. Returns undefined for unsupported or unusable records. */
export function normalize(raw: AcDetail): NormalizedPoi | undefined {
  const poi = asSection(raw?.pointOfInterest) as AcDetail['pointOfInterest'] | undefined
  if (!poi || !isPoiType(poi.poiType)) return undefined
  const lat = poi.mapLocation?.latitude
  const lon = poi.mapLocation?.longitude
  if (!isValidPosition(lat, lon)) return undefined
  const id = String(poi.id)
  if (!/^\d{1,20}$/.test(id)) return undefined

  const values: Record<string, FieldValue> = {}
  for (const def of FIELDS) {
    if (def.key === 'lastModified') {
      const v = newestModified(raw)
      if (v) values.lastModified = v
      continue
    }
    const section = asSection(raw[def.acSection])
    if (!section) continue
    const v = readField(def, section, id)
    if (v !== undefined) values[def.key] = v
  }

  const n: NormalizedPoi = {
    id,
    poiType: poi.poiType,
    name: typeof poi.name === 'string' && poi.name.trim() ? poi.name.trim() : typeLabel(poi.poiType),
    lat,
    lon,
    values
  }
  const description = joinNotes(poi.notes, 'pointOfInterest')
  if (description) n.description = description
  return n
}

// ---- curation ----

/** Field keys a template may carry (fields its POI type's records have). */
export function availableFields(t: PoiType): FieldDef[] {
  return FIELDS.filter((d) => d.types.includes(t))
}

export function defaultFieldKeys(t: PoiType): string[] {
  return FIELDS.filter((d) => d.defaults.includes(t)).map((d) => d.key)
}

/** The switched-on keys for a type: saved choice (filtered) or the defaults. */
export function enabledFieldKeys(t: PoiType, saved: readonly string[] | undefined): Set<string> {
  if (!saved) return new Set(defaultFieldKeys(t))
  const allowed = new Set(availableFields(t).map((d) => d.key))
  return new Set(saved.filter((k) => allowed.has(k)))
}

// ---- projection ----

export interface WaypointResource {
  name: string
  description?: string
  type: string
  feature: {
    type: 'Feature'
    geometry: { type: 'Point'; coordinates: [number, number] }
    properties: Record<string, FieldValue>
  }
  timestamp?: string
}

export function projectWaypoint(
  n: NormalizedPoi,
  enabled: ReadonlySet<string>,
  fetchedAt?: string
): WaypointResource {
  const properties: Record<string, FieldValue> = {
    skIcon: typeSlug(n.poiType),
    readOnly: true
  }
  for (const def of FIELDS) {
    if (!enabled.has(def.key)) continue
    const v = n.values[def.key]
    if (v !== undefined) properties[def.key] = v
  }
  const wp: WaypointResource = {
    name: n.name,
    type: templateId(n.poiType),
    feature: {
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [n.lon, n.lat] },
      properties
    }
  }
  if (n.description) wp.description = n.description
  if (fetchedAt) wp.timestamp = fetchedAt
  return wp
}

// ---- templates ----

function fieldSchema(def: FieldDef): Record<string, unknown> {
  const s: Record<string, unknown> = { title: def.title, readOnly: true }
  switch (def.kind) {
    case 'ynn':
      return { type: 'string', enum: ['Yes', 'No', 'Nearby'], ...s }
    case 'length':
      return { type: 'number', minimum: 0, 'x-sk-category': def.category ?? 'length', ...s }
    case 'count':
      return { type: 'integer', minimum: 0, ...s }
    case 'price':
      return { type: 'number', minimum: 0, ...s }
    case 'rating':
      return { type: 'number', minimum: 0, maximum: 5, ...s }
    case 'flag':
      return { type: 'boolean', ...s }
    case 'date':
      return { type: 'string', format: 'date-time', ...s }
    case 'url':
      return { type: 'string', format: 'uri', ...s }
    default:
      return { type: 'string', ...s }
  }
}

export interface TemplateResource {
  resourceType: 'waypoints'
  id: string
  name: string
  description: string
  icon: string
  icons: string[]
  schema: { type: 'object'; properties: Record<string, unknown> }
  summary?: string[]
  /** Rendered displays (RFC §1.7), generated from the declared fields. */
  views?: TemplateViews
  includeDescription: true
  userCreatable: false
  $source: string
}

export function buildTemplate(t: PoiType, enabled: ReadonlySet<string>): TemplateResource {
  const properties: Record<string, unknown> = {}
  for (const def of availableFields(t)) {
    if (enabled.has(def.key)) properties[def.key] = fieldSchema(def)
  }
  const slug = typeSlug(t)
  const tpl: TemplateResource = {
    resourceType: 'waypoints',
    id: templateId(t),
    name: `${typeLabel(t)} (ActiveCaptain)`,
    description: `ActiveCaptain ${typeLabel(t).toLowerCase()}: community data, read-only`,
    icon: slug,
    icons: [slug],
    schema: { type: 'object', properties },
    includeDescription: true,
    userCreatable: false,
    $source: TEMPLATE_SOURCE
  }
  const summary = (SUMMARY[t] ?? []).filter((k) => k in properties)
  if (summary.length) tpl.summary = summary
  const views = buildViews(new Set(Object.keys(properties)), summary)
  if (views) tpl.views = views
  return tpl
}

/** Template resource key: `<resourceType>:<id>`. */
export function templateKey(t: PoiType): string {
  return `waypoints:${templateId(t)}`
}

export function poiTypeFromTemplateKey(key: string): PoiType | undefined {
  return POI_TYPES.find((t) => templateKey(t) === key)
}
