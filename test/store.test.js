'use strict'
// The store answers every query identically on both backends.
const test = require('node:test')
const assert = require('node:assert/strict')

const { Store, detectBackend } = require('../plugin/store/store')
const { normalize } = require('../plugin/ac/mapping')
const geo = require('../plugin/store/geo')
const rec = require('./fixtures/records')

const ALL = ['Marina', 'Anchorage', 'Business', 'Bridge', 'Hazard', 'Inlet', 'BoatRamp', 'Ferry', 'Dam', 'Lock']

// Points spread around a centre, plus two across the antimeridian.
const POINTS = [
  [1, 'Marina', 38.50, -76.50],
  [2, 'Marina', 38.52, -76.48],
  [3, 'Anchorage', 38.60, -76.40],
  [4, 'Bridge', 38.95, -76.95],
  [5, 'Hazard', 38.10, -76.10],
  [6, 'Marina', 39.50, -76.50],
  [7, 'Inlet', -17.0, 179.9],
  [8, 'Inlet', -17.0, -179.9],
  [9, 'Lock', 38.505, -76.505]
]

function seed(store) {
  // an indexed (incomplete) point is never served
  const cell = geo.cellId(38.5, -76.5)
  store.indexCell(cell, [{ id: '99', poiType: 'Marina', name: 'pending', lat: 38.501, lon: -76.501, rating: 0, reviewCount: 0 }], 5)
  for (const [id, t, lat, lon] of POINTS) {
    const raw = rec.simple(id, t, lat, lon)
    store.saveComplete(normalize(raw), raw, 1000 + id)
  }
}

const CASES = [
  ['position + distance', { position: { latitude: 38.5, longitude: -76.5 }, distance: 5000, types: ALL }],
  ['position + distance + limit', { position: { latitude: 38.5, longitude: -76.5 }, distance: 50000, limit: 3, types: ALL }],
  ['bbox', { bbox: { west: -77, south: 38, east: -76, north: 39 }, types: ALL }],
  ['bbox + limit (nearest the centre)', { bbox: { west: -77, south: 38, east: -76, north: 39 }, limit: 2, types: ALL }],
  ['antimeridian bbox', { bbox: { west: 179, south: -18, east: -179, north: -16 }, types: ALL }],
  ['antimeridian distance', { position: { latitude: -17, longitude: 180 }, distance: 30000, types: ALL }],
  ['type filter', { bbox: { west: -77, south: 38, east: -76, north: 39 }, types: ['Marina'] }],
  ['no types', { bbox: { west: -77, south: 38, east: -76, north: 39 }, types: [] }]
]

const EXPECTED = {
  'position + distance': ['1', '2', '9'],
  'position + distance + limit': ['1', '9', '2'],
  bbox: ['1', '2', '3', '4', '5', '9'],
  'bbox + limit (nearest the centre)': ['1', '9'],
  'antimeridian bbox': ['7', '8'],
  'antimeridian distance': ['7', '8'],
  'type filter': ['1', '2'],
  'no types': []
}

for (const backend of ['rtree', 'index']) {
  test(`queries on the ${backend} backend`, () => {
    const s = new Store({ path: ':memory:', forceBackend: backend === 'index' ? 'index' : undefined })
    assert.equal(s.backend, backend)
    seed(s)
    for (const [name, q] of CASES) {
      const ids = s.query(q).map((r) => r.acId)
      assert.deepEqual(ids, EXPECTED[name], `${backend}: ${name}`)
    }
    assert.equal(s.query({ types: ALL }), undefined, 'no geo')
    assert.equal(s.query({ limit: 4, types: ALL }), undefined, 'a limit alone is not a positioned query')
    s.close()
  })
}

test('both backends give identical results', () => {
  const a = new Store({ path: ':memory:' })
  const b = new Store({ path: ':memory:', forceBackend: 'index' })
  seed(a)
  seed(b)
  for (const [name, q] of CASES) assert.deepEqual(a.query(q), b.query(q), name)
  a.close()
  b.close()
})

test('detectBackend falls back on "no such module: rtree"', () => {
  assert.equal(detectBackend(() => {}), 'rtree')
  assert.equal(
    detectBackend(() => {
      throw new Error('no such module: rtree')
    }),
    'index'
  )
  assert.throws(() =>
    detectBackend(() => {
      throw new Error('disk I/O error')
    })
  )
})

test('indexCell: new, changed and removed ids', () => {
  const s = new Store({ path: ':memory:' })
  const cell = '38_-77'
  const p = (id, name, rating = 4, reviews = 2) => ({ id, poiType: 'Marina', name, lat: 38.5, lon: -76.5, rating, reviewCount: reviews })
  let r = s.indexCell(cell, [p('1', 'A'), p('2', 'B')], 10)
  assert.deepEqual(r, { needDetail: ['1', '2'], changed: [], removed: [], kept: 0 })
  // 1 completes
  s.saveComplete(normalize(rec.simple(1, 'Marina', 38.5, -76.5, 'A')), rec.simple(1, 'Marina', 38.5, -76.5, 'A'), 20)
  // relist: 1's review count changed, 2 still incomplete, 3 new
  r = s.indexCell(cell, [p('1', 'A', 4, 3), p('2', 'B'), p('3', 'C')], 30)
  assert.deepEqual(r, { needDetail: ['2', '3'], changed: ['1'], removed: [], kept: 0 })
  assert.equal(s.getState('1').stale, 1)
  // relist without 1: removed (it was complete)
  r = s.indexCell(cell, [p('2', 'B'), p('3', 'C')], 40)
  assert.deepEqual(r.removed, [{ acId: '1', lat: 38.5, lon: -76.5 }])
  assert.equal(s.getState('1'), undefined)
  assert.equal(s.getCell(cell).listedAt, 40)
  assert.equal(s.getCell(cell).indexed, 2)
  s.close()
})

test('workForCell: incomplete, stale and over-age points', () => {
  const s = new Store({ path: ':memory:' })
  const cell = geo.cellId(38.5, -76.5)
  for (const id of [1, 2]) {
    const raw = rec.simple(id, 'Marina', 38.5, -76.5)
    s.saveComplete(normalize(raw), raw, id === 1 ? 1000 : 100_000)
  }
  s.indexCell(cell, [
    { id: '1', poiType: 'Marina', name: 'Marina 1', lat: 38.5, lon: -76.5, rating: 3, reviewCount: 1 },
    { id: '2', poiType: 'Marina', name: 'Marina 2', lat: 38.5, lon: -76.5, rating: 3, reviewCount: 1 },
    { id: '3', poiType: 'Marina', name: 'new', lat: 38.5, lon: -76.5, rating: 0, reviewCount: 0 }
  ], 0)
  const w = s.workForCell(cell, 50_000, 100_000)
  assert.deepEqual(w.needDetail, ['3'])
  assert.deepEqual(w.refresh, ['1'])
  s.close()
})

test('a saved point survives a reopen and the rtree is rebuilt after an index-backend session', () => {
  const fs = require('node:fs')
  const os = require('node:os')
  const path = require('node:path')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acs-'))
  const file = path.join(dir, 'db.sqlite')
  let s = new Store({ path: file, forceBackend: 'index' })
  const raw = rec.simple(42, 'Marina', 10.5, 20.5)
  s.saveComplete(normalize(raw), raw, 1)
  s.close()
  s = new Store({ path: file })
  assert.equal(s.backend, 'rtree')
  assert.deepEqual(s.query({ position: { latitude: 10.5, longitude: 20.5 }, distance: 100, types: ['Marina'] }).map((r) => r.acId), ['42'])
  assert.equal(s.getRaw('42').raw.pointOfInterest.name, 'Marina 42')
  s.close()
  fs.rmSync(dir, { recursive: true, force: true })
})

test('evict removes least recently served points outside selected cells', () => {
  const s = new Store({ path: ':memory:' })
  for (let i = 1; i <= 300; i++) {
    const lat = i <= 150 ? 10.5 : 20.5
    const raw = rec.simple(i, 'Marina', lat, 30.5)
    raw.pointOfInterest.notes = [{ field: 'PoiNotes', value: 'x'.repeat(4000) + i }]
    s.saveComplete(normalize(raw), raw, i)
  }
  const before = s.usedBytes()
  const evicted = s.evict(Math.floor(before / 2), new Set(['10_30']))
  assert.ok(evicted.length > 0)
  for (const e of evicted) assert.ok(Number(e.acId) > 150, 'selected cell kept')
  s.close()
})

test('clearViewed keeps selected cells only', () => {
  const s = new Store({ path: ':memory:' })
  for (const [id, lat] of [[1, 10.5], [2, 20.5]]) {
    const raw = rec.simple(id, 'Marina', lat, 30.5)
    s.saveComplete(normalize(raw), raw, 1)
  }
  assert.deepEqual(s.clearViewed(new Set(['10_30'])).map((r) => r.acId), ['2'])
  assert.equal(s.counts().complete, 1)
  s.close()
})

test('geo: cells, boxes and the antimeridian', () => {
  assert.equal(geo.cellId(38.9, -76.1), '38_-77')
  assert.equal(geo.cellId(-0.5, 0.5), '-1_0')
  assert.deepEqual(geo.cellBbox('38_-77'), { south: 38, west: -77, north: 39, east: -76 })
  assert.ok(geo.isCellId('38_-77'))
  assert.ok(!geo.isCellId('90_0'))
  assert.ok(!geo.isCellId('38_-77; drop'))
  assert.deepEqual(geo.cellsForBbox({ west: -77, south: 38, east: -76, north: 39 }).sort(), ['38_-76', '38_-77', '39_-76', '39_-77'].sort())
  assert.deepEqual(geo.cellsForBbox({ west: 179.5, south: 0.1, east: -179.5, north: 0.2 }), ['0_179', '0_-180'])
  const b = geo.bboxAround({ latitude: 0, longitude: 179.99 }, 2000)
  assert.ok(b.west > b.east, 'wraps')
  assert.equal(Math.round(geo.haversine(0, 0, 0, 1)), 111195)
})

test('a suspicious list never deletes stored points', () => {
  const s = new Store({ path: ':memory:' })
  const cell = '10_20'
  const listed = []
  for (let i = 1; i <= 30; i++) {
    const raw = rec.simple(i, 'Marina', 10.5, 20.5)
    s.saveComplete(normalize(raw), raw, 1)
    listed.push({ id: String(i), poiType: 'Marina', name: `Marina ${i}`, lat: 10.5, lon: 20.5, rating: 3, reviewCount: 1 })
  }
  s.indexCell(cell, listed, 1)
  // empty list: keep everything
  let r = s.indexCell(cell, [], 2)
  assert.deepEqual(r.removed, [])
  assert.equal(r.kept, 30)
  assert.match(s.getCell(cell).lastError, /kept/)
  // over half missing: keep
  r = s.indexCell(cell, listed.slice(0, 10), 3)
  assert.deepEqual(r.removed, [])
  assert.equal(s.counts().complete, 30)
  // a few missing: those go
  r = s.indexCell(cell, listed.slice(0, 27), 4)
  assert.deepEqual(r.removed.map((x) => x.acId).sort(), ['28', '29', '30'])
  assert.equal(s.getCell(cell).lastError, null)
  s.close()
})

test('points inside an unresolved cluster box are kept', () => {
  const s = new Store({ path: ':memory:' })
  const cell = '10_20'
  const listed = [[1, 10.5], [2, 10.9]].map(([id, lat]) => ({ id: String(id), poiType: 'Marina', name: 'n', lat, lon: 20.5, rating: 0, reviewCount: 0 }))
  s.indexCell(cell, listed, 1)
  for (const [id, lat] of [[1, 10.5], [2, 10.9]]) {
    const raw = rec.simple(id, 'Marina', lat, 20.5)
    s.saveComplete(normalize(raw), raw, 1)
  }
  const keep = (lat) => lat > 10.8
  const r = s.indexCell(cell, [{ id: '3', poiType: 'Marina', name: 'n', lat: 10.1, lon: 20.1, rating: 0, reviewCount: 0 }], 3, keep)
  assert.deepEqual(r.removed.map((x) => x.acId), ['1'])
  assert.ok(s.getState('2'), 'kept inside the cluster box')
  s.close()
})

test('a complete point listed under another cell is re-homed, not refetched', () => {
  const s = new Store({ path: ':memory:' })
  const raw = rec.simple(5, 'Marina', 10.999, 20.5) // detail says cell 10_20
  s.saveComplete(normalize(raw), raw, 1)
  const listed = [{ id: '5', poiType: 'Marina', name: 'Marina 5', lat: 11.0001, lon: 20.5, rating: 3, reviewCount: 1 }]
  let r = s.indexCell('11_20', listed, 2)
  assert.deepEqual(r.needDetail, [])
  assert.equal(s.getState('5').cell, '11_20')
  // a refetch keeps the listed cell
  s.saveComplete(normalize(raw), raw, 3)
  assert.equal(s.getState('5').cell, '11_20')
  r = s.indexCell('11_20', listed, 4)
  assert.deepEqual(r.needDetail, [])
  assert.deepEqual(r.changed, [])
  s.close()
})

test('evict reaches unselected points behind many unserved selected ones', () => {
  const s = new Store({ path: ':memory:' })
  let id = 1
  for (let i = 0; i < 2100; i++, id++) {
    const raw = rec.simple(id, 'Marina', 10.5, 20.5)
    s.saveComplete(normalize(raw), raw, 1)
  }
  const outside = []
  for (let i = 0; i < 300; i++, id++) {
    const raw = rec.simple(id, 'Marina', 30.5, 20.5)
    raw.pointOfInterest.notes = [{ field: 'PoiNotes', value: 'y'.repeat(3000) + id }]
    s.saveComplete(normalize(raw), raw, 1)
    outside.push(String(id))
  }
  s.markServed(outside, 10_000_000)
  const evicted = s.evict(1, new Set(['10_20']))
  assert.equal(evicted.length, 300)
  assert.ok(evicted.every((e) => e.lat === 30.5))
  assert.equal(s.counts().complete, 2100)
  s.close()
})

for (const backend of ['rtree', 'index']) {
  test(`edge cases agree on the ${backend} backend`, () => {
    const s = new Store({ path: ':memory:', forceBackend: backend === 'index' ? 'index' : undefined })
    const pts = [[1, 38.123456789, -76.987654321], [2, 38.0, -77.0], [3, 0.8993, 0]]
    for (const [i, lat, lon] of pts) {
      const raw = rec.simple(i, 'Marina', lat, lon)
      s.saveComplete(normalize(raw), raw, 1)
    }
    const ids = (q) => s.query({ ...q, types: ['Marina'] }).map((r) => r.acId)
    // a bbox whose corner is exactly a point
    assert.deepEqual(ids({ bbox: { west: -76.987654321, south: 38.123456789, east: -76, north: 39 } }), ['1'])
    assert.deepEqual(ids({ bbox: { west: -77, south: 38, east: -76.99, north: 38.01 } }), ['2'])
    // a point just inside the radius, due north
    const d = Math.ceil(require('../plugin/store/geo').haversine(0, 0, 0.8993, 0))
    assert.deepEqual(ids({ position: { latitude: 0, longitude: 0 }, distance: d }), ['3'])
    s.close()
  })
}

test('cell ids: one canonical form; nearest cells walk outward', () => {
  for (const bad of ['-0_5', '05_010', '0_-0', '1_+2']) assert.ok(!geo.isCellId(bad), bad)
  assert.ok(geo.isCellId('0_5'))
  assert.ok(geo.isCellId('-1_-180'))
  const near = geo.nearestCells({ west: -180, south: -90, east: 180, north: 90 }, { latitude: 25.5, longitude: -80.5 }, 9)
  assert.equal(near.length, 9)
  assert.equal(near[0], '25_-81')
  for (const c of near) {
    const [la, lo] = c.split('_').map(Number)
    assert.ok(Math.abs(la - 25) <= 1 && Math.abs(lo + 81) <= 1, c)
  }
  // across the antimeridian
  const am = geo.nearestCells({ west: 179, south: 0, east: -179, north: 1 }, { latitude: 0.5, longitude: 180 }, 9)
  assert.deepEqual(am.sort(), ['0_-180', '0_179'])
})

test('the geo index leads every candidate query (never the state/type index)', () => {
  for (const backend of ['rtree', 'index']) {
    const s = new Store({ path: ':memory:', forceBackend: backend === 'index' ? 'index' : undefined })
    const plan = s.explainCandidates()
    assert.ok(!/poi_state_type/.test(plan), `${backend}: ${plan}`)
    if (backend === 'index') assert.match(plan, /poi_geo/)
    else assert.match(plan, /SCAN r VIRTUAL TABLE INDEX \d+:[^ ]*D/)
    s.close()
  }
})

test('an empty list whose only points sit in an unresolved cluster is not an error', () => {
  const s = new Store({ path: ':memory:' })
  const raw = rec.simple(1, 'Marina', 10.5, 20.5)
  s.saveComplete(normalize(raw), raw, 1)
  const r = s.indexCell('10_20', [], 2, () => true)
  assert.deepEqual(r.removed, [])
  assert.equal(r.kept, 0)
  assert.equal(s.getCell('10_20').lastError, null)
  s.close()
})

test('the deletion guard: 10 missing go, 11 of 20 are kept', () => {
  for (const [missing, expectRemoved] of [[10, 10], [11, 0]]) {
    const s = new Store({ path: ':memory:' })
    const listed = []
    for (let i = 1; i <= 20; i++) {
      const raw = rec.simple(i, 'Marina', 10.5, 20.5)
      s.saveComplete(normalize(raw), raw, 1)
      listed.push({ id: String(i), poiType: 'Marina', name: `Marina ${i}`, lat: 10.5, lon: 20.5, rating: 3, reviewCount: 1 })
    }
    s.indexCell('10_20', listed, 1)
    const r = s.indexCell('10_20', listed.slice(missing), 2)
    assert.equal(r.removed.length, expectRemoved, `${missing} missing`)
    s.close()
  }
})

test('a point that moved far from its listed cell is re-homed on refresh', () => {
  const s = new Store({ path: ':memory:' })
  const raw = rec.simple(8, 'Marina', 10.5, 20.5)
  s.saveComplete(normalize(raw), raw, 1)
  assert.equal(s.getState('8').cell, '10_20')
  const moved = rec.simple(8, 'Marina', 12.5, 20.5)
  s.saveComplete(normalize(moved), moved, 2)
  assert.equal(s.getState('8').cell, '12_20')
  s.close()
})

test('nearestCells is fast for a small view and exact at high latitude', () => {
  const area = geo.bboxAround({ latitude: 25, longitude: -80.5 }, 5000)
  const t0 = performance.now()
  for (let i = 0; i < 200; i++) geo.nearestCells(area, { latitude: 25, longitude: -80.5 }, 9)
  assert.ok((performance.now() - t0) / 200 < 2, 'well under 2 ms a call')
  assert.deepEqual(geo.nearestCells(area, { latitude: 25, longitude: -80.5 }, 9).sort(), ['24_-81', '25_-81'])
  const world = { west: -180, south: -90, east: 180, north: 90 }
  const near = geo.nearestCells(world, { latitude: 70.2, longitude: 0.5 }, 6)
  assert.ok(near.includes('70_-2') && near.includes('70_2'), near.join(' '))
})

test('waypoint ids outlive eviction and Clear viewed of served points; only a point ActiveCaptain dropped is forgotten', () => {
  const { waypointId } = require('../plugin/ac/mapping')
  const known = (s, n) => s.lookupUuid(waypointId(n))?.acId
  for (const backend of ['rtree', 'index']) {
    const s = new Store({ path: ':memory:', forceBackend: backend === 'index' ? 'index' : undefined })
    const listed = (id, lat) => ({ id, name: id, rating: 0, reviewCount: 0, lat, lon: -76.5, poiType: 'Marina' })
    const complete = (n, lat) => {
      const raw = rec.simple(n, 'Hazard', lat, -76.6)
      s.saveComplete(normalize(raw), raw, 1)
    }
    s.indexCell('38_-77', [listed('501', 38.5), listed('504', 38.4)], 1)
    complete(502, 38.6)
    complete(503, 40.6)
    complete(505, 38.7)
    assert.equal(known(s, '501'), '501', `${backend}: indexed rows too (P0 fetch)`)
    assert.deepEqual(s.lookupUuid(waypointId('502')), { acId: '502', poiType: 'Hazard' })
    assert.equal(s.lookupUuid(waypointId('502').toUpperCase())?.acId, '502', 'ids match without case')
    assert.equal(known(s, '999'), undefined)

    s.evict(0, new Set())
    assert.equal(s.getState('502'), undefined, 'evicted')
    assert.equal(known(s, '502'), '502', `${backend}: id kept after eviction`)
    complete(505, 38.7)
    s.clearViewed(new Set())
    assert.equal(s.getState('505'), undefined, 'cleared')
    assert.equal(known(s, '505'), '505', `${backend}: a served point's id is kept after Clear viewed`)
    assert.equal(known(s, '501'), undefined, `${backend}: a never-complete point's id goes with Clear viewed`)

    // Gone from ActiveCaptain: forgotten, with or without a row.
    s.deletePoi('502')
    assert.equal(known(s, '502'), undefined, 'detail gone, no row')
    complete(503, 40.6)
    s.deletePoi('503')
    assert.equal(known(s, '503'), undefined, 'detail gone, with row')
    s.indexCell('38_-77', [listed('501', 38.5), listed('504', 38.4)], 2)
    s.indexCell('38_-77', [listed('504', 38.4)], 3)
    assert.equal(known(s, '501'), undefined, 'gone from the list')
    assert.equal(known(s, '504'), '504')
    s.close()
  }
})

test('a point fetched on demand into a cell whose list never had it is not deleted by that list', () => {
  const { waypointId } = require('../plugin/ac/mapping')
  const s = new Store({ path: ':memory:' })
  // Detail position in 38_-77, but ActiveCaptain lists it in the next cell.
  const raw = rec.simple(601, 'Marina', 38.5, -76.5)
  s.saveComplete(normalize(raw), raw, 1)
  const res = s.indexCell('38_-77', [{ id: '602', name: 'x', rating: 0, reviewCount: 0, lat: 38.4, lon: -76.5, poiType: 'Marina' }], 2)
  assert.deepEqual(res.removed, [])
  assert.equal(s.getState('601').state, 'complete')
  assert.equal(s.lookupUuid(waypointId('601'))?.acId, '601')
  // Listed later in its own cell: re-homed, and from then on that list decides.
  s.indexCell('39_-77', [{ id: '601', name: 'Marina 601', rating: 0, reviewCount: 0, lat: 39.01, lon: -76.5, poiType: 'Marina' }], 3)
  assert.equal(s.getState('601').cell, '39_-77')
  s.close()
})

test('a store written under another schema is deleted on open and starts empty', () => {
  const fs = require('node:fs')
  const os = require('node:os')
  const path = require('node:path')
  const { DatabaseSync } = require('node:sqlite')
  // an older schema, and a file with no meta table at all
  const variants = {
    'schema 2': [
      'CREATE TABLE poi (rid INTEGER PRIMARY KEY, ac_id TEXT, uuid TEXT)',
      `INSERT INTO poi (ac_id, uuid) VALUES ('77', 'x')`,
      'CREATE TABLE meta (k TEXT PRIMARY KEY, v TEXT)',
      `INSERT INTO meta VALUES ('schema', '2'), ('backend', 'rtree')`
    ],
    'no meta': ['CREATE TABLE poi (rid INTEGER PRIMARY KEY, ac_id TEXT)', `INSERT INTO poi (ac_id) VALUES ('77')`],
    'meta of another shape': ['CREATE TABLE meta (name TEXT)'],
    'not a database': 'this is not SQLite',
    malformed: 'truncate' // a current store cut short: SQLITE_CORRUPT
  }
  for (const [name, ddl] of Object.entries(variants)) {
    for (const backend of ['rtree', 'index']) {
      const forceBackend = backend === 'index' ? 'index' : undefined
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acs-'))
      const file = path.join(dir, 'db.sqlite')
      fs.writeFileSync(path.join(dir, 'settings.json'), '{}')
      if (ddl === 'truncate') {
        const good = new Store({ path: file })
        for (let i = 0; i < 50; i++) {
          const raw = rec.simple(1000 + i, 'Marina', 10, 20)
          good.saveComplete(normalize(raw), raw, 1)
        }
        good.close()
        fs.truncateSync(file, 100)
      } else if (typeof ddl === 'string') fs.writeFileSync(file, ddl)
      else {
        const old = new DatabaseSync(file)
        for (const sql of ddl) old.exec(sql)
        old.close()
      }
      fs.writeFileSync(`${file}-wal`, 'stale') // left by an old build: deleted with the store
      const logs = []
      const s = new Store({ path: file, forceBackend, log: (m) => logs.push(m) })
      assert.equal(s.backend, backend)
      assert.equal(s.getMeta('schema'), '3', name)
      assert.equal(s.db.prepare('SELECT count(*) n FROM poi').get().n, 0, `${name}: starts empty`)
      const cols = s.db.prepare('PRAGMA table_info(poi)').all().map((c) => c.name)
      assert.ok(cols.includes('state') && !cols.includes('uuid'), `${name}: current columns`)
      assert.ok(logs.some((m) => /^store .*: deleted/.test(m)), `${name}: logged`)
      const raw = rec.simple(5, 'Marina', 10, 20)
      s.saveComplete(normalize(raw), raw, 1)
      s.close()
      assert.ok(fs.existsSync(path.join(dir, 'settings.json')), `${name}: other files kept`)
      assert.ok(!fs.existsSync(`${file}-wal`) && !fs.existsSync(`${file}-shm`), `${name}: no WAL left after close`)
      const again = new Store({ path: file, forceBackend }) // current schema: kept
      assert.equal(again.getState('5')?.state, 'complete', `${name}/${backend}: kept on reopen`)
      assert.equal(again.query({ position: { latitude: 10, longitude: 20 }, distance: 100, types: ['Marina'] }).length, 1)
      again.close()
      fs.rmSync(dir, { recursive: true, force: true })
    }
  }
})

test('a store that cannot be read for another reason is never deleted', () => {
  const fs = require('node:fs')
  const os = require('node:os')
  const path = require('node:path')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acs-'))
  const file = path.join(dir, 'db.sqlite')
  fs.mkdirSync(file) // a directory where the file should be: cannot open
  assert.throws(() => new Store({ path: file }))
  assert.ok(fs.statSync(file).isDirectory(), 'left in place')
  fs.rmSync(file, { recursive: true })

  // a current store locked by another connection: busy, kept with its data
  const good = new Store({ path: file })
  good.setMeta('marker', 'kept')
  good.close()
  const { DatabaseSync } = require('node:sqlite')
  const lock = new DatabaseSync(file)
  lock.exec("PRAGMA locking_mode = EXCLUSIVE; BEGIN EXCLUSIVE; INSERT INTO meta VALUES ('locked', '1')")
  assert.throws(() => new Store({ path: file }), (e) => (e.errcode & 0xff) === 5)
  lock.exec('COMMIT')
  lock.close()
  const again = new Store({ path: file })
  assert.equal(again.getMeta('marker'), 'kept')
  again.close()
  fs.rmSync(dir, { recursive: true, force: true })
})
