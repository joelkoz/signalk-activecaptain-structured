'use strict'
// Rate limiter, queue, delta coalescing, settings validation.
const test = require('node:test')
const assert = require('node:assert/strict')

const { RateLimiter, clampRate, MAX_RATE, DEFAULT_RATE } = require('../plugin/engine/rate')
const { WorkQueue } = require('../plugin/engine/queue')
const { DeltaCoalescer } = require('../plugin/engine/deltas')
const { validateSettings, defaultSettings, loadSettings, saveSettings } = require('../plugin/settings')

function fakeClock() {
  let t = 0
  const sleeps = []
  return {
    now: () => t,
    sleep: async (ms) => {
      sleeps.push(ms)
      t += ms
    },
    sleeps
  }
}

test('rate limiter spaces requests by 1/rate and never exceeds the hard cap', async () => {
  assert.equal(clampRate(100), MAX_RATE)
  assert.equal(clampRate(0), 0.2)
  assert.equal(clampRate('x'), DEFAULT_RATE)
  assert.equal(DEFAULT_RATE, 2, '0.5 s between requests by default')
  const clock = fakeClock()
  const r = new RateLimiter(2, clock)
  await r.acquire()
  await r.acquire()
  await r.acquire()
  assert.deepEqual(clock.sleeps, [500, 500])
  r.setRate(50)
  assert.equal(r.getRate(), 4)
})

test('backoff doubles from 2 s to 5 min and resets on success', async () => {
  const clock = fakeClock()
  const r = new RateLimiter(1, clock)
  const seen = []
  for (let i = 0; i < 10; i++) {
    r.penalize()
    seen.push(r.getBackoff())
  }
  assert.deepEqual(seen.slice(0, 4), [2000, 4000, 8000, 16000])
  assert.equal(seen.at(-1), 300000)
  r.reward()
  assert.equal(r.getBackoff(), 0)
})

test('queue: priority first, lists before details, nearest the focus first', () => {
  const q = new WorkQueue()
  q.add({ kind: 'detail', acId: 'far', cell: 'a', priority: 1, lat: 10, lon: 10 })
  q.add({ kind: 'detail', acId: 'near', cell: 'a', priority: 1, lat: 0.1, lon: 0.1 })
  q.add({ kind: 'list', cell: 'b', priority: 1, lat: 20, lon: 20 })
  q.add({ kind: 'detail', acId: 'p3', cell: 'c', priority: 3, lat: 0, lon: 0 })
  q.add({ kind: 'detail', acId: 'p0', cell: '', priority: 0, lat: 50, lon: 50 })
  q.setFocus({ latitude: 0, longitude: 0 })
  const order = []
  let i
  while ((i = q.take())) order.push(i.kind === 'list' ? `list:${i.cell}` : i.acId)
  assert.deepEqual(order, ['p0', 'list:b', 'near', 'far', 'p3'])
})

test('queue: adding again keeps the more urgent priority', () => {
  const q = new WorkQueue()
  q.add({ kind: 'detail', acId: 'x', cell: 'a', priority: 3, lat: 0, lon: 0 })
  q.add({ kind: 'detail', acId: 'x', cell: 'a', priority: 1, lat: 0, lon: 0 })
  q.add({ kind: 'detail', acId: 'x', cell: 'a', priority: 2, lat: 0, lon: 0 })
  assert.deepEqual(q.depthByPriority(), [0, 1, 0, 0])
})

test('deltas coalesce per id, flush at 50 values or after the timer', async () => {
  const sent = []
  const d = new DeltaCoalescer((v) => sent.push(v), 20, 3)
  d.push('ac-1', { a: 1 })
  d.push('ac-1', { a: 2 })
  d.push('ac-2', null)
  assert.equal(sent.length, 0)
  d.push('ac-3', { c: 3 })
  assert.equal(sent.length, 1, 'flushed at the cap')
  assert.deepEqual(sent[0], [
    { path: 'resources.waypoints.ac-1', value: { a: 2 } },
    { path: 'resources.waypoints.ac-2', value: null },
    { path: 'resources.waypoints.ac-3', value: { c: 3 } }
  ])
  d.push('ac-4', { d: 4 })
  await new Promise((r) => setTimeout(r, 40))
  assert.equal(sent.length, 2)
  d.clear()
})

test('settings: validation, unknown keys rejected, field keys checked per type', () => {
  assert.equal(validateSettings({}).ok, true)
  assert.deepEqual(validateSettings({}).value, defaultSettings())
  assert.match(validateSettings({ bogus: 1 }).error, /unknown setting/)
  assert.match(validateSettings({ servedTypes: ['Marina', 'Volcano'] }).error, /servedTypes/)
  assert.match(validateSettings({ fields: { Bridge: ['fuelDiesel'] } }).error, /not a Bridge field/)
  assert.match(validateSettings({ cells: ['38_-77', 'x'] }).error, /cells/)
  assert.match(validateSettings({ ratePerSecond: 5 }).error, /between/)
  assert.match(validateSettings({ maxAgeDays: 1 }).error, /between/)
  const ok = validateSettings({ servedTypes: ['Lock', 'Marina'], fields: { Marina: ['rating', 'rating'] }, cells: ['38_-77'], ratePerSecond: 0.5, maxAgeDays: 30, diskCapMB: 200 })
  assert.equal(ok.ok, true)
  assert.deepEqual(ok.value.servedTypes, ['Marina', 'Lock'], 'canonical order')
  assert.deepEqual(ok.value.fields.Marina, ['rating'])
})

test('settings: load/save round trip; a broken file yields defaults with a warning', () => {
  const fs = require('node:fs')
  const os = require('node:os')
  const path = require('node:path')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acs-'))
  const file = path.join(dir, 'settings.json')
  const warnings = []
  assert.deepEqual(loadSettings(file, (m) => warnings.push(m)), defaultSettings())
  const s = { ...defaultSettings(), cells: ['1_2'] }
  saveSettings(file, s)
  assert.deepEqual(loadSettings(file, (m) => warnings.push(m)), s)
  fs.writeFileSync(file, '{oops')
  assert.deepEqual(loadSettings(file, (m) => warnings.push(m)), defaultSettings())
  assert.equal(warnings.length, 1)
  fs.rmSync(dir, { recursive: true, force: true })
})

test('settings: a partial update keeps what it does not name', () => {
  const base = { ...defaultSettings(), cells: ['1_2'], ratePerSecond: 2, fields: { Marina: ['rating'] } }
  const v = validateSettings({ servedTypes: ['Marina'] }, base)
  assert.equal(v.ok, true)
  assert.deepEqual(v.value.cells, ['1_2'])
  assert.equal(v.value.ratePerSecond, 2)
  assert.deepEqual(v.value.fields, { Marina: ['rating'] })
  assert.deepEqual(v.value.servedTypes, ['Marina'])
  assert.deepEqual(validateSettings({ fields: {} }, base).value.fields, {}, 'fields replaced as a whole')
})

test('the limiter wait ends when its signal aborts', async () => {
  const r = new RateLimiter(0.2)
  await r.acquire()
  r.penalize()
  r.penalize()
  const ac = new AbortController()
  const t0 = Date.now()
  const p = r.acquire(ac.signal)
  setTimeout(() => ac.abort(new Error('stopped')), 20)
  await assert.rejects(p, /stopped/)
  assert.ok(Date.now() - t0 < 1000)
})
