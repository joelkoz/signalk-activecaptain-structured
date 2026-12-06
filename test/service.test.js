'use strict'
// Engine + service against a fake ActiveCaptain (no network).
const test = require('node:test')
const assert = require('node:assert/strict')

const { Service, QueryError, NoAreaQueryError, parsePosition, parseBbox } = require('../plugin/service')
const { Store } = require('../plugin/store/store')
const { RateLimiter } = require('../plugin/engine/rate')
const { AcNetworkError } = require('../plugin/ac/client')
const { defaultSettings } = require('../plugin/settings')
const rec = require('./fixtures/records')
const { waypointId: id } = require('../plugin/ac/mapping')

/** A fake ActiveCaptain world: id → record. */
function fakeAc(records) {
  const world = new Map(records.map((r) => [String(r.pointOfInterest.id), r]))
  const client = {
    requests: 0,
    offline: false,
    lists: [],
    details: [],
    async listCell(b) {
      if (this.offline) throw new AcNetworkError('fetch failed')
      this.requests++
      this.lists.push(b)
      return { points: this.listPoints(b), unresolved: [] }
    },
    listPoints(b) {
      const out = []
      for (const [id, r] of world) {
        const { latitude: lat, longitude: lon } = r.pointOfInterest.mapLocation
        if (lat >= b.south && lat < b.north && lon >= b.west && lon < b.east) {
          out.push({ id, poiType: r.pointOfInterest.poiType, name: r.pointOfInterest.name, lat, lon, rating: 0, reviewCount: 0 })
        }
      }
      return out
    },
    async getDetail(id) {
      if (this.offline) throw new AcNetworkError('fetch failed')
      this.requests++
      this.details.push(id)
      return world.get(id)
    }
  }
  return { world, client }
}

function makeService(records, settings = {}) {
  const { world, client } = fakeAc(records)
  const store = new Store({ path: ':memory:' })
  const deltas = []
  const svc = new Service({
    store,
    client,
    limiter: new RateLimiter(3),
    settings: { ...defaultSettings(), ...settings },
    sendDelta: (values) => deltas.push(...values),
    debug: () => {},
    error: () => {}
  })
  return { svc, store, client, world, deltas }
}

async function until(fn, ms = 3000) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (fn()) return
    await new Promise((r) => setTimeout(r, 10))
  }
  throw new Error('timed out')
}

const HERE = { position: [-76.5, 38.5], distance: 20000 }

test('a viewed area lists its cells, fetches details and pushes deltas', async () => {
  const { svc, client, deltas } = makeService([rec.marina(), rec.bridge(), rec.simple(7, 'Hazard', 38.51, -76.49)])
  svc.start()
  assert.deepEqual(svc.listWaypoints(HERE), {}, 'nothing stored yet: answers at once, empty')
  await until(() => deltas.length >= 3)
  await new Promise((r) => setTimeout(r, 1100)) // coalescer flush
  const ids = deltas.map((d) => d.path).sort()
  assert.deepEqual(ids, ['7', '900001', '900002'].map((n) => `resources.waypoints.${id(n)}`).sort())
  const wp = deltas.find((d) => d.path.endsWith(id('900001'))).value
  assert.equal(wp.type, 'actcapt:marina')
  const listed = svc.listWaypoints(HERE)
  assert.deepEqual(Object.keys(listed).sort(), ['7', '900001', '900002'].map(id).sort())
  assert.equal(client.lists.length, 1, 'one cell listed')
  // Listed within 24 h: viewing again does not relist.
  svc.listWaypoints({ position: [-76.4, 38.6], distance: 20000 })
  await new Promise((r) => setTimeout(r, 50))
  assert.equal(client.lists.length, 1)
  await svc.stop()
})

test('types switched off are neither fetched nor served', async () => {
  const { svc, client } = makeService([rec.marina(), rec.bridge()], { servedTypes: ['Marina'] })
  svc.start()
  svc.listWaypoints(HERE)
  await until(() => svc.status().complete === 1)
  await new Promise((r) => setTimeout(r, 50))
  assert.deepEqual(client.details, ['900001'])
  assert.deepEqual(Object.keys(svc.listWaypoints(HERE)), [id('900001')])
  assert.deepEqual(Object.keys(svc.templates()), ['waypoints:actcapt:marina'])
  await svc.stop()
})

test('serve switches apply live in recently answered areas', async () => {
  const { svc, deltas } = makeService([rec.marina(), rec.bridge()])
  svc.start()
  svc.listWaypoints(HERE)
  await until(() => svc.status().complete === 2)
  await new Promise((r) => setTimeout(r, 1100))
  deltas.length = 0
  svc.updateSettings({ ...svc.getSettings(), servedTypes: ['Bridge'] })
  await new Promise((r) => setTimeout(r, 1100))
  assert.deepEqual(deltas, [{ path: `resources.waypoints.${id('900001')}`, value: null }])
  deltas.length = 0
  svc.updateSettings({ ...svc.getSettings(), servedTypes: ['Marina', 'Bridge'] })
  await new Promise((r) => setTimeout(r, 1100))
  assert.equal(deltas.length, 1)
  assert.equal(deltas[0].value.type, 'actcapt:marina')
  await svc.stop()
})

test('curation changes templates and waypoints, without deltas', async () => {
  const { svc, deltas } = makeService([rec.marina()])
  svc.start()
  svc.listWaypoints(HERE)
  await until(() => svc.status().complete === 1)
  await new Promise((r) => setTimeout(r, 1100))
  deltas.length = 0
  svc.updateSettings({ ...svc.getSettings(), fields: { Marina: ['fuelDiesel'] } })
  const tpl = svc.templates()['waypoints:actcapt:marina']
  assert.deepEqual(Object.keys(tpl.schema.properties), ['fuelDiesel'])
  const wp = svc.listWaypoints(HERE)[id('900001')]
  assert.deepEqual(wp.feature.properties, { skIcon: 'marina', readOnly: true, fuelDiesel: 'Yes' })
  await new Promise((r) => setTimeout(r, 1100))
  assert.equal(deltas.length, 0)
  await svc.stop()
})

test('a point gone from the list is deleted with a null delta', async () => {
  const { svc, world, deltas } = makeService([rec.marina(), rec.bridge()])
  svc.start()
  svc.listWaypoints(HERE)
  await until(() => svc.status().complete === 2)
  world.delete('900002')
  svc.refreshCell('38_-77')
  await until(() => deltas.some((d) => d.path.endsWith(id('900002')) && d.value === null))
  assert.equal(svc.status().complete, 1)
  await svc.stop()
})

test('getResource path: a P0 fetch for an unknown id', async () => {
  const { svc } = makeService([rec.lock()])
  svc.start()
  assert.equal(svc.waypoint('900003'), undefined)
  assert.equal(await svc.engine.fetchNow('900003'), true)
  assert.equal(svc.waypoint('900003').type, 'actcapt:lock')
  assert.equal(await svc.engine.fetchNow('424242', 500), false, 'unknown on ActiveCaptain')
  await svc.stop()
})

test('offline: stored points still serve and status says offline', async () => {
  const { svc, client } = makeService([rec.marina(), rec.simple(55, 'Marina', 45.5, 10.5)])
  svc.start()
  svc.listWaypoints(HERE)
  await until(() => svc.status().complete === 1)
  client.offline = true
  svc.listWaypoints({ position: [10.5, 45.5], distance: 20000 })
  await until(() => svc.status().online === false)
  assert.ok(svc.status().offlineSince)
  assert.deepEqual(Object.keys(svc.listWaypoints(HERE)), [id('900001')])
  assert.equal(await svc.engine.fetchNow('55'), false, 'P0 does not wait while offline')
  await svc.stop()
})

test('queries: geo required; the limit-only probe is rejected (Freeboard then loads by area)', async () => {
  const { svc } = makeService([rec.marina()])
  assert.throws(() => svc.parseQuery({}), NoAreaQueryError)
  assert.throws(() => svc.parseQuery({ limit: 501 }), NoAreaQueryError)
  const notNoArea = (e) => e instanceof QueryError && !(e instanceof NoAreaQueryError)
  assert.throws(() => svc.parseQuery({ position: '[-76.5,38.5]' }), notNoArea, 'position without distance is malformed')
  assert.throws(() => svc.parseQuery({ position: 'nowhere', distance: 5 }), notNoArea)
  assert.throws(() => svc.parseQuery({ bbox: [1, 2, 3] }), notNoArea)
  const q = svc.parseQuery({ position: '[-76.5,38.5]', distance: '500', limit: '3', zoom: 12, href: 'x' })
  assert.deepEqual(q.position, { latitude: 38.5, longitude: -76.5 })
  assert.equal(q.distance, 500)
  assert.equal(q.limit, 3)
  svc.store.close()
})

test('parsePosition / parseBbox accept the server forms', () => {
  assert.deepEqual(parsePosition([-76.5, 38.5]), { latitude: 38.5, longitude: -76.5 })
  assert.deepEqual(parsePosition('-76.5,38.5'), { latitude: 38.5, longitude: -76.5 })
  assert.deepEqual(parsePosition({ latitude: 1, longitude: 2 }), { latitude: 1, longitude: 2 })
  assert.equal(parsePosition([200, 0]), undefined)
  assert.deepEqual(parseBbox([-77, 38, -76, 39]), { west: -77, south: 38, east: -76, north: 39 })
  assert.deepEqual(parseBbox('179,-1,-179,1'), { west: 179, south: -1, east: -179, north: 1 })
  assert.equal(parseBbox([0, 5, 1, 4]), undefined)
})

test('status reports store, queue and backend', () => {
  const { svc } = makeService([])
  const s = svc.status()
  assert.equal(s.storeBackend, 'rtree')
  assert.equal(s.online, true)
  assert.equal(s.byType.Lock, 0)
  svc.store.close()
})

test('pre-fetched points far from any viewed area send no deltas', async () => {
  const far = rec.simple(66, 'Marina', 10.5, 20.5)
  const { svc, deltas } = makeService([rec.marina(), far], { cells: ['10_20'] })
  svc.start()
  await until(() => svc.status().complete === 1)
  await new Promise((r) => setTimeout(r, 1100))
  assert.deepEqual(deltas, [], 'nobody is looking at cell 10_20')
  svc.listWaypoints(HERE)
  await until(() => deltas.some((d) => d.path.endsWith(id('900001'))))
  await svc.stop()
})

test('stop() returns promptly even during a long backoff', async () => {
  const { svc } = makeService([rec.marina()])
  svc.limiter.penalize()
  for (let i = 0; i < 8; i++) svc.limiter.penalize()
  svc.start()
  svc.listWaypoints(HERE)
  await new Promise((r) => setTimeout(r, 50))
  const t0 = Date.now()
  await svc.stop()
  assert.ok(Date.now() - t0 < 1000, `stopped in ${Date.now() - t0} ms`)
})

test('moving the view drops P1 work elsewhere unless its cell is selected', () => {
  const { svc } = makeService([], { cells: ['10_20'] })
  const q = svc.engine.queue
  q.add({ kind: 'detail', acId: '1', cell: '10_20', priority: 1, lat: 10.5, lon: 20.5 })
  q.add({ kind: 'detail', acId: '2', cell: '30_20', priority: 1, lat: 30.5, lon: 20.5 })
  svc.engine.viewed({ west: -77, south: 38, east: -76, north: 39 }, { latitude: 38.5, longitude: -76.5 })
  assert.ok(q.has('detail:1'))
  assert.ok(!q.has('detail:2'))
  assert.deepEqual(q.depthByPriority().slice(0, 3), [0, 1, 1], 'selected cell work now P2; new view list at P1')
  svc.store.close()
})

test('removals outside viewed areas send no null delta', async () => {
  const far = rec.simple(66, 'Marina', 10.5, 20.5)
  const { svc, deltas, world } = makeService([rec.marina(), far], { cells: ['10_20'] })
  svc.start()
  svc.listWaypoints(HERE)
  await until(() => svc.status().complete === 2)
  await new Promise((r) => setTimeout(r, 1100))
  deltas.length = 0
  world.delete('66')
  world.delete('900001')
  svc.refreshCell('10_20')
  svc.refreshCell('38_-77')
  await until(() => svc.status().complete === 0)
  await new Promise((r) => setTimeout(r, 1100))
  assert.deepEqual(deltas, [{ path: `resources.waypoints.${id('900001')}`, value: null }])
  await svc.stop()
})

test('status and the engine report the cell being listed and points found so far', async () => {
  const { svc, client } = makeService([rec.marina()], { cells: ['38_-77'] })
  let release
  const seen = []
  const inner = client.listCell.bind(client)
  client.listCell = async (b, signal, onProgress) => {
    onProgress(1)
    seen.push(svc.status().listing)
    await new Promise((r) => (release = r))
    return inner(b, signal, onProgress)
  }
  svc.start()
  await until(() => seen.length === 1)
  assert.deepEqual(seen[0], { cell: '38_-77', found: 1 })
  assert.equal(svc.status().queue.total, 0, 'the running list is not in the queue')
  release()
  await until(() => svc.status().listing === null && svc.status().complete === 1)
  await svc.stop()
})

test('the waypoints provider refuses a query with no area as one friendly log line', async () => {
  const util = require('node:util')
  const { waypointsProvider, NO_AREA_REFUSAL } = require('../plugin/providers')
  const { svc } = makeService([rec.marina()])
  const errors = []
  const p = waypointsProvider(() => svc, (m) => errors.push(m))
  assert.match(NO_AREA_REFUSAL, /^signalk-activecaptain-structured: /)
  for (const query of [{}, { limit: 501 }]) {
    const err = await p.listResources(query).then(
      () => assert.fail('a query with no area must reject'),
      (e) => e
    )
    assert.ok(err instanceof Error)
    assert.equal(err.message, NO_AREA_REFUSAL)
    // The server logs it with console.error: one line, no stack frames.
    assert.equal(err.stack, NO_AREA_REFUSAL)
    assert.doesNotMatch(util.inspect(err), /\n|\bat /)
    assert.equal(util.inspect(err), `[${NO_AREA_REFUSAL}]`)
  }
  // Malformed geo keeps its plain error, with its stack.
  for (const query of [{ position: 'nowhere', distance: 5 }, { bbox: [1, 2, 3] }, { position: '[-76.5,38.5]' }]) {
    const err = await p.listResources(query).then(() => assert.fail('must reject'), (e) => e)
    assert.notEqual(err.message, NO_AREA_REFUSAL)
    assert.match(err.stack, /\n\s+at /)
  }
  assert.deepEqual(errors, [], 'a refusal is not a provider failure')
  svc.store.close()
})

test('the waypoints provider finds points by their UUID, fetching listed ones on demand', async () => {
  const { waypointsProvider } = require('../plugin/providers')
  const { svc, store } = makeService([rec.marina(), rec.lock()])
  const errors = []
  const p = waypointsProvider(() => svc, (m) => errors.push(m))
  svc.start()
  svc.listWaypoints(HERE)
  await until(() => svc.status().complete >= 1)
  const wp = await p.getResource(id('900001'))
  assert.equal(wp.type, 'actcapt:marina')
  // Listed but not yet complete: a P0 fetch, then served.
  const lock = rec.lock().pointOfInterest
  store.indexCell('9_9', [{ id: String(lock.id), name: lock.name, rating: 0, reviewCount: 0, lat: 9.5, lon: 9.5, poiType: 'Lock' }], Date.now())
  assert.equal((await p.getResource(id(String(lock.id)))).type, 'actcapt:lock')
  // Evicted: still found by id, fetched again on demand.
  store.evict(0, new Set())
  assert.equal(store.getState('900001'), undefined)
  assert.equal((await p.getResource(id('900001'))).type, 'actcapt:marina')
  // Another provider's waypoint: not found, quietly.
  await assert.rejects(p.getResource('9f0b2a4e-0000-4000-8000-000000000000'), /not found/)
  assert.deepEqual(errors, [])
  await svc.stop()
})

test('getResource neither serves nor fetches a known point of a type switched off', async () => {
  const { waypointsProvider } = require('../plugin/providers')
  const { svc, store, client } = makeService([rec.marina(), rec.bridge()])
  const p = waypointsProvider(() => svc, () => {})
  svc.start()
  svc.listWaypoints(HERE)
  await until(() => svc.status().complete === 2)
  store.evict(0, new Set())
  svc.updateSettings({ ...svc.getSettings(), servedTypes: ['Bridge'] })
  const before = client.details.length
  await assert.rejects(p.getResource(id('900001')), /not found/)
  await new Promise((r) => setTimeout(r, 50))
  assert.equal(client.details.length, before, 'no ActiveCaptain request')
  // Served again: fetched on demand and marked served (off the eviction list).
  svc.updateSettings({ ...svc.getSettings(), servedTypes: ['Marina', 'Bridge'] })
  assert.equal((await p.getResource(id('900001'))).type, 'actcapt:marina')
  const row = store.db.prepare(`SELECT last_served_at FROM poi WHERE ac_id = '900001'`).get()
  assert.ok(row.last_served_at > 0)
  await svc.stop()
})
