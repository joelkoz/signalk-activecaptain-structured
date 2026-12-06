// The three read-only resource providers: waypoints, templates and the
// plotterExtensions manifest.

import { UUID_RE, poiTypeFromTemplateKey, buildTemplate } from '../ac/mapping'
import { NoAreaQueryError, QueryError, type Service } from '../service'

export interface ProviderMethods {
  listResources(query: Record<string, unknown>): Promise<Record<string, unknown>>
  getResource(id: string, property?: string): Promise<object>
  setResource(id: string, value: Record<string, unknown>): Promise<void>
  deleteResource(id: string): Promise<void>
}

// The server prints a provider's rejection with console.error, so the
// deliberate refusal of a query with no area is worded for the boater reading
// the server log, and carries no stack frames.
export const NO_AREA_REFUSAL =
  'signalk-activecaptain-structured: declined a waypoint list with no map area. ' +
  'This is normal (map apps such as Freeboard-SK ask this when they load or refresh waypoints); ' +
  'nothing is wrong.'

function noAreaRefusal(): Error {
  const e = new Error(NO_AREA_REFUSAL)
  e.stack = NO_AREA_REFUSAL
  return e
}

const readOnly = (what: string) => async () => {
  throw new Error(`${what} from ActiveCaptain are read-only`)
}

export function waypointsProvider(
  getService: () => Service | undefined,
  error: (msg: string) => void
): ProviderMethods {
  return {
    async listResources(query) {
      const svc = getService()
      if (!svc) return {}
      try {
        return svc.listWaypoints(query ?? {})
      } catch (e) {
        // A query without geo must reject: the server drops this provider
        // from merged lists and Freeboard treats the source as large.
        if (e instanceof NoAreaQueryError) throw noAreaRefusal()
        if (e instanceof QueryError) throw new Error(e.message)
        error(`listResources failed: ${(e as Error).message}`)
        return {}
      }
    },
    async getResource(id) {
      if (!UUID_RE.test(id)) throw new Error(`${id} is not an ActiveCaptain waypoint id`)
      const svc = getService()
      if (!svc) throw new Error(`Waypoint ${id} not found`)
      let wp
      try {
        // Ids are hashes, so only a point this store has listed or fetched
        // can be resolved; any other UUID (another provider's waypoint) is
        // simply not found.
        // A type switched off is neither served nor fetched.
        const known = svc.store.lookupUuid(id)
        if (known && svc.servedTypes().includes(known.poiType)) {
          wp = svc.waypoint(known.acId)
          if (!wp && (await svc.engine.fetchNow(known.acId))) wp = svc.waypoint(known.acId)
          // Served: keeps a point fetched on demand off the eviction list.
          if (wp) svc.markServed(known.acId)
        }
      } catch (e) {
        error(`getResource ${id} failed: ${(e as Error).message}`)
      }
      if (!wp) throw new Error(`Waypoint ${id} not found`)
      return wp
    },
    setResource: readOnly('Waypoints'),
    deleteResource: readOnly('Waypoints')
  }
}

export function templatesProvider(getService: () => Service | undefined): ProviderMethods {
  return {
    async listResources(query) {
      const svc = getService()
      if (!svc) return {}
      const rt = query?.resourceType
      if (rt !== undefined && rt !== 'waypoints') return {}
      return svc.templates()
    },
    async getResource(id) {
      const svc = getService()
      const t = poiTypeFromTemplateKey(id)
      if (!svc || !t || !svc.servedTypes().includes(t)) throw new Error(`Template ${id} not found`)
      return buildTemplate(t, svc.enabledFields(t))
    },
    setResource: readOnly('Templates'),
    deleteResource: readOnly('Templates')
  }
}

export const PANEL_URL = '/signalk-activecaptain-structured/panel.html'
export const WEBAPP_PANEL_URL = '/signalk-activecaptain-structured/index.html'

export function buildManifest(version: string): Record<string, unknown> {
  return {
    name: 'ActiveCaptain',
    description: 'ActiveCaptain points of interest: which types to show, fetch status, pre-fetch areas and fields.',
    version,
    apiVersion: '1',
    requires: ['buttons', 'panels.iframe'],
    optional: ['windows', 'display', 'nightMode', 'panels.state'],
    buttons: [
      {
        id: 'actcapt-toggle',
        title: 'ActiveCaptain',
        slot: 'mapToolbar',
        icon: 'sailing',
        action: { type: 'togglePanel', panel: 'actcapt-panel' }
      }
    ],
    panels: [
      { id: 'actcapt-panel', title: 'ActiveCaptain', type: 'iframe', url: PANEL_URL, lifecycle: 'keepAlive' },
      { id: 'actcapt-webapp', title: 'ActiveCaptain areas and fields', type: 'iframe', url: WEBAPP_PANEL_URL }
    ]
  }
}

export function manifestProvider(
  pluginId: string,
  version: string,
  isRunning: () => boolean
): ProviderMethods {
  return {
    async listResources() {
      return isRunning() ? { [pluginId]: buildManifest(version) } : {}
    },
    async getResource(id) {
      if (!isRunning() || id !== pluginId) throw new Error(`No such plotterExtensions resource: ${id}`)
      return buildManifest(version)
    },
    setResource: readOnly('Manifests'),
    deleteResource: readOnly('Manifests')
  }
}
