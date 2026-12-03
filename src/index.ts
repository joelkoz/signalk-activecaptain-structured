// signalk-activecaptain-structured: ActiveCaptain points of interest as
// structured waypoints. This is the only module that touches the Signal K
// `app` object; everything else receives narrow functions.

import { join } from 'node:path'
import { readFileSync } from 'node:fs'

import { AcClient } from './ac/client'
import { RateLimiter } from './engine/rate'
import { loadSettings } from './settings'
import { Store } from './store/store'
import { Service } from './service'
import { manifestProvider, templatesProvider, waypointsProvider } from './providers'
import { registerRoutes, type RouterLike } from './api/routes'

const PLUGIN_ID = 'signalk-activecaptain-structured'
const STATUS_INTERVAL_MS = 15_000

function packageVersion(): string {
  try {
    return (JSON.parse(readFileSync(join(__dirname, '..', 'package.json'), 'utf8')) as { version: string }).version
  } catch {
    return '0.0.0'
  }
}

// The subset of the server API this plugin uses (feature-detected where the
// server may be older).
interface App {
  debug(msg: string): void
  error(msg: string): void
  getDataDirPath(): string
  handleMessage(id: string, msg: unknown, skVersion?: string): void
  registerResourceProvider?(p: { type: string; methods: unknown }): void
  setPluginStatus?(msg: string): void
  setPluginError?(msg: string): void
  pluginsMap?: Record<string, unknown>
  getPluginOptions?(id: string): { enabled?: boolean } | undefined
}

export = function activeCaptainPlugin(app: App) {
  const version = packageVersion()
  let svc: Service | undefined
  let store: Store | undefined
  let statusTimer: NodeJS.Timeout | undefined
  let providersRegistered = false

  const debug = (m: string) => app.debug(m)
  const error = (m: string) => app.error(m)

  const registerProviders = () => {
    if (providersRegistered) return
    if (typeof app.registerResourceProvider !== 'function') {
      error('this server has no resource provider API; nothing will be served')
      return
    }
    const get = () => svc
    app.registerResourceProvider({ type: 'waypoints', methods: waypointsProvider(get, error) })
    app.registerResourceProvider({ type: 'templates', methods: templatesProvider(get) })
    app.registerResourceProvider({
      type: 'plotterExtensions',
      methods: manifestProvider(PLUGIN_ID, version, () => !!svc)
    })
    providersRegistered = true
  }

  const updateStatus = () => {
    if (!svc || typeof app.setPluginStatus !== 'function') return
    const s = svc.status() as { online: boolean; complete: number; queue: { total: number }; oldPluginEnabled: boolean }
    const parts = [
      s.online ? 'Online' : 'Offline, serving stored points',
      `${s.complete.toLocaleString('en-US')} points stored`,
      s.queue.total ? `${s.queue.total} queued` : 'idle'
    ]
    if (s.oldPluginEnabled) parts.push('signalk-activecaptain-resources is also enabled: points will show twice')
    app.setPluginStatus(parts.join(' · '))
  }

  return {
    id: PLUGIN_ID,
    name: 'ActiveCaptain Points of Interest',
    description:
      'ActiveCaptain points of interest as structured waypoints. Settings are in the ActiveCaptain panel in Freeboard-SK and in the ActiveCaptain web app.',

    schema: () => ({
      type: 'object',
      description:
        'Nothing to configure here. Choose which POI types to show in the ActiveCaptain panel in Freeboard-SK; pick pre-fetch areas and fields in the "ActiveCaptain Points of Interest" web app.',
      properties: {}
    }),

    start() {
      const dir = app.getDataDirPath()
      const settingsPath = join(dir, 'settings.json')
      const settings = loadSettings(settingsPath, (m) => error(m))
      store = new Store({ path: join(dir, 'activecaptain.sqlite'), log: debug })
      const limiter = new RateLimiter(settings.ratePerSecond)
      const client = new AcClient({
        limiter,
        userAgent: `${PLUGIN_ID}/${version} (+https://github.com/joelkoz/${PLUGIN_ID})`
      })
      svc = new Service({
        store,
        client,
        limiter,
        settings,
        settingsPath,
        sendDelta: (values) => app.handleMessage(PLUGIN_ID, { updates: [{ values }] }, 'v2'),
        debug,
        error,
        pluginEnabled: (id) => !!app.pluginsMap?.[id] && app.getPluginOptions?.(id)?.enabled === true
      })
      registerProviders()
      // The plugin wrapper around handleMessage drops the v2 flag on current
      // servers (it takes two parameters), so these deltas also land in the v1
      // data model. The service only sends deltas for points in areas a client
      // asked about, which keeps that small.
      if (app.handleMessage.length < 3) {
        debug('server drops the v2 flag on plugin deltas; waypoint deltas also reach the v1 data model')
      }
      svc.start()
      if (svc.oldPluginEnabled()) {
        error('signalk-activecaptain-resources is also enabled: ActiveCaptain points will appear twice')
      }
      statusTimer = setInterval(updateStatus, STATUS_INTERVAL_MS)
      statusTimer.unref?.()
      updateStatus()
    },

    async stop() {
      if (statusTimer) clearInterval(statusTimer)
      statusTimer = undefined
      const s = svc
      svc = undefined
      await s?.stop()
      store?.close()
      store = undefined
    },

    registerWithRouter(router: RouterLike) {
      registerRoutes(router, () => svc, error)
    }
  }
}
