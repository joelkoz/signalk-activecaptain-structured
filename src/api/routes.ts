// Private API under /plugins/signalk-activecaptain-structured/api/.
//
// Reads are open to read-only users and writes to read-write users on
// servers with `router.access()` (2.31+); older servers keep the default
// admin gate.

import { FIELDS, SECTION_TITLES } from '../ac/fields'
import { POI_TYPES } from '../ac/types'
import { SUMMARY, defaultFieldKeys, templateId, typeLabel, typeSlug } from '../ac/mapping'
import { validateSettings, LIMITS } from '../settings'
import { cellsForBbox, isCellId } from '../store/geo'
import { parseBbox, type Service } from '../service'

export interface Req {
  query: Record<string, unknown>
  params: Record<string, string>
  body?: unknown
}
export interface Res {
  status(code: number): Res
  json(body: unknown): void
}
type Handler = (req: Req, res: Res) => void
interface Registrar {
  get(path: string, h: Handler): unknown
  put(path: string, h: Handler): unknown
  post(path: string, h: Handler): unknown
  delete(path: string, h: Handler): unknown
}
export interface RouterLike extends Registrar {
  access?: (level: 'readonly' | 'readwrite') => Registrar
}

function fail(res: Res, code: number, message: string): void {
  res.status(code).json({ state: 'FAILED', statusCode: code, message })
}

export function registerRoutes(
  router: RouterLike,
  getService: () => Service | undefined,
  error: (msg: string) => void
): void {
  const ro: Registrar = typeof router.access === 'function' ? router.access('readonly') : router
  const rw: Registrar = typeof router.access === 'function' ? router.access('readwrite') : router

  const withService =
    (fn: (svc: Service, req: Req, res: Res) => void): Handler =>
    (req, res) => {
      const svc = getService()
      if (!svc) return fail(res, 503, 'ActiveCaptain plugin is not running')
      try {
        fn(svc, req, res)
      } catch (e) {
        error(`api: ${(e as Error).message}`)
        fail(res, 500, (e as Error).message)
      }
    }

  ro.get('/api/status', withService((svc, _req, res) => res.json(svc.status())))

  ro.get('/api/settings', withService((svc, _req, res) => res.json({ settings: svc.getSettings(), limits: LIMITS })))

  rw.put(
    '/api/settings',
    withService((svc, req, res) => {
      const v = validateSettings(req.body, svc.getSettings())
      if (!v.ok) return fail(res, 400, v.error)
      svc.updateSettings(v.value)
      res.json({ settings: svc.getSettings() })
    })
  )

  ro.get(
    '/api/cells',
    withService((svc, req, res) => {
      const bbox = parseBbox(req.query.bbox)
      if (!bbox) return fail(res, 400, 'bbox=west,south,east,north required')
      const selected = new Set(svc.getSettings().cells)
      const ids = new Set([...cellsForBbox(bbox, 2000), ...selected])
      const queued = new Set<string>()
      for (const id of ids) if (svc.engine.queue.has(`list:${id}`)) queued.add(id)
      const active = svc.engine.status().listing
      const listing = (id: string) => (active?.cell === id ? active.found : null)
      const cells = svc.store.getCells([...ids]).map((c) => ({
        id: c.cellId,
        listedAt: c.listedAt ? new Date(c.listedAt).toISOString() : null,
        indexed: c.indexed,
        complete: c.complete,
        error: c.lastError,
        selected: selected.has(c.cellId),
        queued: queued.has(c.cellId),
        listing: listing(c.cellId)
      }))
      const known = new Set(cells.map((c) => c.id))
      for (const id of selected) {
        if (!known.has(id)) {
          cells.push({
            id,
            listedAt: null,
            indexed: 0,
            complete: 0,
            error: null,
            selected: true,
            queued: queued.has(id),
            listing: listing(id)
          })
        }
      }
      res.json({ cells })
    })
  )

  rw.post(
    '/api/cells/:id/refresh',
    withService((svc, req, res) => {
      if (!isCellId(req.params.id)) return fail(res, 400, 'bad cell id')
      svc.refreshCell(req.params.id)
      res.json({ state: 'QUEUED' })
    })
  )

  ro.get(
    '/api/fields',
    withService((svc, _req, res) => {
      res.json({
        sections: SECTION_TITLES,
        types: POI_TYPES.map((t) => ({
          type: t,
          label: typeLabel(t),
          icon: typeSlug(t),
          templateId: templateId(t),
          summary: SUMMARY[t] ?? [],
          defaults: defaultFieldKeys(t),
          enabled: [...svc.enabledFields(t)]
        })),
        fields: FIELDS.map((f) => ({
          key: f.key,
          title: f.title,
          section: f.section,
          kind: f.kind,
          category: f.category ?? null,
          types: f.types
        }))
      })
    })
  )

  rw.delete(
    '/api/store/viewed',
    withService((svc, _req, res) => {
      res.json({ removed: svc.clearViewed() })
    })
  )
}
