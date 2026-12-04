// The plugin's private API, shared by the web app and the panel.

export const API = '/plugins/signalk-activecaptain-structured/api'

export type PoiType =
  | 'Marina'
  | 'Anchorage'
  | 'Business'
  | 'Bridge'
  | 'Hazard'
  | 'Inlet'
  | 'BoatRamp'
  | 'Ferry'
  | 'Dam'
  | 'Lock'

export interface Settings {
  servedTypes: PoiType[]
  fields: Partial<Record<PoiType, string[]>>
  cells: string[]
  ratePerSecond: number
  maxAgeDays: number
  diskCapMB: number
}

export interface Limits {
  maxCells: number
  maxAgeDays: { min: number; max: number }
  diskCapMB: { min: number; max: number }
  rate: { min: number; max: number }
}

export interface Status {
  online: boolean
  offlineSince: string | null
  activity: string
  /** The cell being listed now, and the points found in it so far. */
  listing: { cell: string; found: number } | null
  queue: { p0: number; p1: number; p2: number; p3: number; total: number }
  ratePerSecond: number
  backoffMs: number
  requests: number
  storeBytes: number
  storeBackend: 'rtree' | 'index'
  indexed: number
  complete: number
  byType: Record<PoiType, number>
  servedTypes: PoiType[]
  viewedCells: string[]
  lastError: string | null
}

export interface CellState {
  id: string
  listedAt: string | null
  indexed: number
  complete: number
  error: string | null
  selected: boolean
  queued: boolean
  /** Points found so far while this cell is being listed; null otherwise. */
  listing: number | null
}

export interface FieldInfo {
  key: string
  title: string
  section: string
  kind: string
  category: string | null
  types: PoiType[]
}

export interface TypeInfo {
  type: PoiType
  label: string
  icon: string
  templateId: string
  summary: string[]
  defaults: string[]
  enabled: string[]
}

export interface FieldsInfo {
  sections: Record<string, string>
  types: TypeInfo[]
  fields: FieldInfo[]
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message)
  }
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    credentials: 'include',
    ...init,
    headers: { Accept: 'application/json', ...(init?.body ? { 'Content-Type': 'application/json' } : {}) }
  })
  if (!res.ok) {
    let msg = `${res.status} ${res.statusText}`
    try {
      const b = (await res.json()) as { message?: string }
      if (b?.message) msg = b.message
    } catch {
      // not JSON
    }
    if (res.status === 401 || res.status === 403) msg = 'You need read/write access to change these settings.'
    throw new ApiError(res.status, msg)
  }
  return (await res.json()) as T
}

export const api = {
  status: () => call<Status>('/status'),
  settings: () => call<{ settings: Settings; limits: Limits }>('/settings'),
  saveSettings: (s: Settings) => call<{ settings: Settings }>('/settings', { method: 'PUT', body: JSON.stringify(s) }),
  cells: (bbox: [number, number, number, number]) => call<{ cells: CellState[] }>(`/cells?bbox=${bbox.join(',')}`),
  refreshCell: (id: string) => call<unknown>(`/cells/${encodeURIComponent(id)}/refresh`, { method: 'POST' }),
  fields: () => call<FieldsInfo>('/fields'),
  clearViewed: () => call<{ removed: number }>('/store/viewed', { method: 'DELETE' })
}

/**
 * Read-modify-write: re-reads the settings so a change made elsewhere (the
 * panel, another device) is not overwritten.
 */
export async function patchSettings(fn: (s: Settings) => Settings): Promise<Settings> {
  const { settings } = await api.settings()
  return (await api.saveSettings(fn(settings))).settings
}

export const OLD_PLUGIN_ID = 'signalk-activecaptain-resources'

/**
 * Is the plugin this one replaces running? Its notes provider is then
 * registered, which the public resources API lists (with the user's session).
 */
export async function oldPluginActive(): Promise<boolean> {
  try {
    const res = await fetch('/signalk/v2/api/resources/notes/_providers', { credentials: 'include' })
    if (!res.ok) return false
    const ids = (await res.json()) as unknown
    return Array.isArray(ids) && ids.includes(OLD_PLUGIN_ID)
  } catch {
    return false
  }
}

/** Can the signed-in user write settings? (security off counts as yes) */
export async function canWrite(): Promise<boolean> {
  try {
    const res = await fetch('/skServer/loginStatus', { credentials: 'include' })
    const s = (await res.json()) as { status?: string; userLevel?: string; authenticationRequired?: boolean }
    if (s.authenticationRequired === false) return true
    return s.status === 'loggedIn' && (s.userLevel === 'admin' || s.userLevel === 'readwrite')
  } catch {
    return false
  }
}

export const TYPE_LABELS: Record<PoiType, string> = {
  Marina: 'Marinas',
  Anchorage: 'Anchorages',
  Business: 'Businesses',
  Bridge: 'Bridges',
  Hazard: 'Hazards',
  Inlet: 'Inlets',
  BoatRamp: 'Boat ramps',
  Ferry: 'Ferries',
  Dam: 'Dams',
  Lock: 'Locks'
}

export const POI_TYPES = Object.keys(TYPE_LABELS) as PoiType[]

export function formatBytes(n: number): string {
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`
}

export function formatAge(iso: string | null): string {
  if (!iso) return 'never'
  const ms = Date.now() - Date.parse(iso)
  const d = Math.floor(ms / 86_400_000)
  if (d >= 1) return `${d} d ago`
  const h = Math.floor(ms / 3_600_000)
  if (h >= 1) return `${h} h ago`
  return `${Math.max(1, Math.floor(ms / 60_000))} min ago`
}

export function formatCount(n: number): string {
  return n.toLocaleString()
}
