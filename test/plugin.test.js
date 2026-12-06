'use strict'
// The plugin against a fake server app: lifecycle, providers, routes.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const pluginFactory = require('../plugin/index')

function fakeApp(dir) {
  const providers = {}
  const messages = []
  return {
    providers,
    messages,
    debug: () => {},
    error: () => {},
    getDataDirPath: () => dir,
    handleMessage: (id, msg, v) => messages.push({ id, msg, v }),
    registerResourceProvider: (p) => {
      providers[p.type] = p.methods
    },
    setPluginStatus: () => {}
  }
}

function fakeRouter() {
  const routes = []
  const reg = (level) => ({
    get: (p, h) => routes.push({ m: 'GET', p, level, h }),
    put: (p, h) => routes.push({ m: 'PUT', p, level, h }),
    post: (p, h) => routes.push({ m: 'POST', p, level, h }),
    delete: (p, h) => routes.push({ m: 'DELETE', p, level, h })
  })
  return { routes, ...reg('admin'), access: (level) => reg(level) }
}

function call(route, req = {}) {
  let code = 200
  let body
  const res = {
    status(c) {
      code = c
      return res
    },
    json(b) {
      body = b
    }
  }
  route.h({ query: {}, params: {}, ...req }, res)
  return { code, body }
}

test('plugin shape, schema and providers', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acs-'))
  const app = fakeApp(dir)
  const p = pluginFactory(app)
  assert.equal(p.id, 'signalk-activecaptain-structured')
  const schema = typeof p.schema === 'function' ? p.schema() : p.schema
  assert.equal(schema.type, 'object')
  p.start({})
  assert.deepEqual(Object.keys(app.providers).sort(), ['plotterExtensions', 'templates', 'waypoints'])
  const manifests = await app.providers.plotterExtensions.listResources({})
  const man = manifests['signalk-activecaptain-structured']
  assert.equal(man.apiVersion, '1')
  assert.ok(man.requires.includes('panels.iframe'))
  assert.equal(man.panels[0].url, '/signalk-activecaptain-structured/panel.html')
  const tpls = await app.providers.templates.listResources({})
  assert.equal(Object.keys(tpls).length, 10)
  assert.deepEqual(await app.providers.templates.listResources({ resourceType: 'routes' }), {})
  await assert.rejects(app.providers.waypoints.listResources({}), /declined a waypoint list with no map area/)
  await assert.rejects(app.providers.waypoints.listResources({ limit: 501 }), /declined a waypoint list with no map area/)
  await assert.rejects(app.providers.waypoints.getResource('ac-123'), /not an ActiveCaptain/)
  await assert.rejects(app.providers.waypoints.getResource('9f0b2a4e-0000-4000-8000-000000000000'), /not found/)
  await assert.rejects(app.providers.waypoints.setResource('9f0b2a4e-0000-4000-8000-000000000000', {}), /read-only/)
  await assert.rejects(app.providers.templates.deleteResource('waypoints:actcapt:marina'), /read-only/)
  await p.stop()
  assert.deepEqual(await app.providers.plotterExtensions.listResources({}), {}, 'no manifest while stopped')
  assert.ok(fs.existsSync(path.join(dir, 'activecaptain.sqlite')))
  fs.rmSync(dir, { recursive: true, force: true })
})

test('routes: access levels, settings round trip, validation', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acs-'))
  const app = fakeApp(dir)
  const p = pluginFactory(app)
  const router = fakeRouter()
  p.registerWithRouter(router)
  const r = (m, pth) => router.routes.find((x) => x.m === m && x.p === pth)
  assert.equal(call(r('GET', '/api/status')).code, 503, 'not running yet')
  p.start({})
  const levels = Object.fromEntries(router.routes.map((x) => [`${x.m} ${x.p}`, x.level]))
  assert.deepEqual(levels, {
    'GET /api/status': 'readonly',
    'GET /api/settings': 'readonly',
    'PUT /api/settings': 'readwrite',
    'GET /api/cells': 'readonly',
    'POST /api/cells/:id/refresh': 'readwrite',
    'GET /api/fields': 'readonly',
    'DELETE /api/store/viewed': 'readwrite'
  })
  const st = call(r('GET', '/api/status'))
  assert.equal(st.code, 200)
  assert.equal(st.body.storeBackend, 'rtree')
  const bad = call(r('PUT', '/api/settings'), { body: { servedTypes: ['Volcano'] } })
  assert.equal(bad.code, 400)
  const good = call(r('PUT', '/api/settings'), { body: { servedTypes: ['Marina'], fields: { Marina: ['rating'] }, cells: [] } })
  assert.equal(good.code, 200)
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8')).servedTypes, ['Marina'])
  const f = call(r('GET', '/api/fields')).body
  assert.equal(f.types.length, 10)
  assert.deepEqual(f.types.find((t) => t.type === 'Marina').enabled, ['rating'])
  assert.ok(f.fields.length > 100)
  assert.equal(call(r('GET', '/api/cells'), { query: {} }).code, 400)
  assert.deepEqual(call(r('GET', '/api/cells'), { query: { bbox: '-77,38,-76,39' } }).body, { cells: [] })
  assert.equal(call(r('POST', '/api/cells/:id/refresh'), { params: { id: 'nope' } }).code, 400)
  await p.stop()
  // settings persist across a restart
  const p2 = pluginFactory(app)
  p2.registerWithRouter(fakeRouter())
  p2.start({})
  assert.deepEqual(Object.keys(await app.providers.templates.listResources({})), ['waypoints:actcapt:marina'])
  await p2.stop()
  fs.rmSync(dir, { recursive: true, force: true })
})

test('routes fall back to the default gate on servers without access()', () => {
  const app = fakeApp(fs.mkdtempSync(path.join(os.tmpdir(), 'acs-')))
  const p = pluginFactory(app)
  const router = fakeRouter()
  delete router.access
  p.registerWithRouter(router)
  assert.ok(router.routes.every((x) => x.level === 'admin'))
})
