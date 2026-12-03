// Server-wide settings, stored as settings.json in the plugin data dir.

import { readFileSync, renameSync, writeFileSync } from 'node:fs'

import { POI_TYPES, isPoiType, type PoiType } from './ac/types'
import { availableFields } from './ac/mapping'
import { isCellId } from './store/geo'
import { DEFAULT_RATE, MAX_RATE, MIN_RATE } from './engine/rate'

export interface Settings {
  /** POI types fetched and served (server-wide). */
  servedTypes: PoiType[]
  /** Switched-on field keys per type; an absent type uses the defaults. */
  fields: Partial<Record<PoiType, string[]>>
  /** Selected pre-fetch cells. */
  cells: string[]
  ratePerSecond: number
  maxAgeDays: number
  diskCapMB: number
}

export const LIMITS = {
  maxCells: 400,
  maxAgeDays: { min: 7, max: 365 },
  diskCapMB: { min: 50, max: 20_000 },
  rate: { min: MIN_RATE, max: MAX_RATE }
} as const

export function defaultSettings(): Settings {
  return {
    servedTypes: [...POI_TYPES],
    fields: {},
    cells: [],
    ratePerSecond: DEFAULT_RATE,
    maxAgeDays: 90,
    diskCapMB: 500
  }
}

const KEYS = new Set(['servedTypes', 'fields', 'cells', 'ratePerSecond', 'maxAgeDays', 'diskCapMB'])

export type Validation = { ok: true; value: Settings } | { ok: false; error: string }

function num(v: unknown, name: string, min: number, max: number): number | string {
  if (typeof v !== 'number' || !Number.isFinite(v)) return `${name} must be a number`
  if (v < min || v > max) return `${name} must be between ${min} and ${max}`
  return v
}

/**
 * Validates a settings document. Keys it leaves out keep their value in
 * `base` (the current settings), so a partial update changes only what it
 * names. Unknown keys are rejected.
 */
export function validateSettings(input: unknown, base: Settings = defaultSettings()): Validation {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, error: 'settings must be an object' }
  }
  const o = input as Record<string, unknown>
  for (const k of Object.keys(o)) {
    if (!KEYS.has(k)) return { ok: false, error: `unknown setting: ${k}` }
  }
  const out: Settings = { ...base, servedTypes: [...base.servedTypes], fields: { ...base.fields }, cells: [...base.cells] }

  if ('servedTypes' in o) {
    if (!Array.isArray(o.servedTypes) || !o.servedTypes.every(isPoiType)) {
      return { ok: false, error: `servedTypes must list POI types (${POI_TYPES.join(', ')})` }
    }
    out.servedTypes = POI_TYPES.filter((t) => (o.servedTypes as string[]).includes(t))
  }
  if ('fields' in o) {
    const f = o.fields
    if (!f || typeof f !== 'object' || Array.isArray(f)) return { ok: false, error: 'fields must be an object' }
    out.fields = {}
    for (const [t, keys] of Object.entries(f as Record<string, unknown>)) {
      if (!isPoiType(t)) return { ok: false, error: `fields: unknown POI type ${t}` }
      if (!Array.isArray(keys) || !keys.every((k) => typeof k === 'string')) {
        return { ok: false, error: `fields.${t} must be a list of field keys` }
      }
      const allowed = new Set(availableFields(t).map((x) => x.key))
      const bad = keys.find((k) => !allowed.has(k))
      if (bad) return { ok: false, error: `fields.${t}: ${bad} is not a ${t} field` }
      out.fields[t] = [...new Set(keys as string[])]
    }
  }
  if ('cells' in o) {
    if (!Array.isArray(o.cells) || !o.cells.every(isCellId)) {
      return { ok: false, error: 'cells must be a list of cell ids like "38_-77"' }
    }
    const cells = [...new Set(o.cells as string[])]
    if (cells.length > LIMITS.maxCells) return { ok: false, error: `at most ${LIMITS.maxCells} cells` }
    out.cells = cells
  }
  if ('ratePerSecond' in o) {
    const v = num(o.ratePerSecond, 'ratePerSecond', LIMITS.rate.min, LIMITS.rate.max)
    if (typeof v === 'string') return { ok: false, error: v }
    out.ratePerSecond = v
  }
  if ('maxAgeDays' in o) {
    const v = num(o.maxAgeDays, 'maxAgeDays', LIMITS.maxAgeDays.min, LIMITS.maxAgeDays.max)
    if (typeof v === 'string') return { ok: false, error: v }
    out.maxAgeDays = Math.round(v)
  }
  if ('diskCapMB' in o) {
    const v = num(o.diskCapMB, 'diskCapMB', LIMITS.diskCapMB.min, LIMITS.diskCapMB.max)
    if (typeof v === 'string') return { ok: false, error: v }
    out.diskCapMB = Math.round(v)
  }
  return { ok: true, value: out }
}

/** Reads settings; a missing or invalid file yields the defaults. */
export function loadSettings(path: string, warn: (m: string) => void): Settings {
  let text: string
  try {
    text = readFileSync(path, 'utf8')
  } catch {
    return defaultSettings()
  }
  try {
    const v = validateSettings(JSON.parse(text))
    if (v.ok) return v.value
    warn(`settings.json ignored: ${v.error}`)
  } catch (e) {
    warn(`settings.json ignored: ${(e as Error).message}`)
  }
  return defaultSettings()
}

export function saveSettings(path: string, s: Settings): void {
  const tmp = `${path}.tmp`
  writeFileSync(tmp, JSON.stringify(s, null, 2))
  renameSync(tmp, path)
}
