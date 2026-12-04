'use strict'
// The ActiveCaptain client against recorded response shapes (synthetic values).
const test = require('node:test')
const assert = require('node:assert/strict')

const { AcClient, AcHttpError, AcNetworkError } = require('../plugin/ac/client')
const { RateLimiter } = require('../plugin/engine/rate')

const fastClock = { now: () => Date.now(), sleep: () => Promise.resolve() }

function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

function entry(id, poiType, lat, lon, extra = {}) {
  return { id: String(id), mapLocation: { latitude: lat, longitude: lon }, name: `P${id}`, poiType, reviewSummary: { averageRating: 4, numberOfReviews: 2 }, poiCount: 1, ...extra }
}

test('listCell splits clusters at higher zoom and keeps points inside the cell', async () => {
  const calls = []
  const fetch = async (url, init) => {
    const body = JSON.parse(init.body)
    calls.push(body)
    if (body.zoomLevel === 17) {
      return json({
        pointsOfInterest: [
          entry(1, 'Marina', 38.5, -76.5),
          entry('1431213232111413403', 'Marina', 38.25, -76.96, { poiCount: 2, name: undefined }),
          entry(3, 'Anchorage', 39.2, -76.5) // outside the cell
        ]
      })
    }
    // zoom 18 around the cluster: its members plus a neighbour already listed
    return json({ pointsOfInterest: [entry(10, 'Marina', 38.2499, -76.966), entry(11, 'Business', 38.2501, -76.9655), entry(1, 'Marina', 38.5, -76.5)] })
  }
  const c = new AcClient({ userAgent: 'test', limiter: new RateLimiter(3, fastClock), fetch })
  const progress = []
  const got = await c.listCell({ south: 38, north: 39, west: -77, east: -76 }, undefined, (n) => progress.push(n))
  assert.deepEqual(got.points.map((p) => p.id).sort(), ['1', '10', '11'])
  assert.deepEqual(progress, [1, 3], 'points found so far, after each request')
  assert.deepEqual(got.unresolved, [])
  assert.equal(calls.length, 2)
  assert.equal(calls[1].zoomLevel, 18)
  assert.ok(calls[1].north - calls[1].south < 0.01, 'small box around the cluster')
  assert.equal(c.requests, 2)
})

test('requests carry an honest User-Agent and JSON headers', async () => {
  let seen
  const fetch = async (url, init) => {
    seen = { url, init }
    return json({ pointOfInterest: { id: 5, poiType: 'Marina', mapLocation: { latitude: 1, longitude: 1 } } })
  }
  const c = new AcClient({ userAgent: 'signalk-activecaptain-structured/1.0', limiter: new RateLimiter(3, fastClock), fetch })
  await c.getDetail('5')
  assert.match(seen.url, /\/community\/api\/v1\/points-of-interest\/5\/summary$/)
  assert.equal(seen.init.headers['User-Agent'], 'signalk-activecaptain-structured/1.0')
  assert.equal(seen.init.headers.Accept, 'application/json')
})

test('getDetail: 404 is undefined (deleted on ActiveCaptain)', async () => {
  const c = new AcClient({ userAgent: 't', limiter: new RateLimiter(3, fastClock), fetch: async () => new Response('', { status: 404 }) })
  assert.equal(await c.getDetail('1'), undefined)
})

test('429 and 5xx back off and throw a retryable AcHttpError', async () => {
  const limiter = new RateLimiter(3, fastClock)
  const c = new AcClient({ userAgent: 't', limiter, fetch: async () => new Response('', { status: 429 }) })
  await assert.rejects(c.getDetail('1'), (e) => e instanceof AcHttpError && e.status === 429)
  assert.equal(limiter.getBackoff(), 2000)
  await assert.rejects(c.getDetail('1'))
  assert.equal(limiter.getBackoff(), 4000)
})

test('a network failure is an AcNetworkError', async () => {
  const c = new AcClient({ userAgent: 't', limiter: new RateLimiter(3, fastClock), fetch: async () => { throw new TypeError('fetch failed') } })
  await assert.rejects(c.listBbox({ south: 0, north: 1, west: 0, east: 1 }), AcNetworkError)
})

test('a 200 without a record is an error, not a silent success', async () => {
  const c = new AcClient({ userAgent: 't', limiter: new RateLimiter(3, fastClock), fetch: async () => json({}) })
  await assert.rejects(c.getDetail('1'), AcHttpError)
})

test('a list that is not a list is an error, never "no points"', async () => {
  const lim = () => new RateLimiter(3, fastClock)
  const box = { south: 0, north: 1, west: 0, east: 1 }
  const c404 = new AcClient({ userAgent: 't', limiter: lim(), fetch: async () => new Response('', { status: 404 }) })
  await assert.rejects(c404.listBbox(box), (e) => e instanceof AcHttpError && e.status === 404)
  const cEmpty = new AcClient({ userAgent: 't', limiter: lim(), fetch: async () => json({}) })
  await assert.rejects(cEmpty.listBbox(box), AcHttpError)
  const cNull = new AcClient({ userAgent: 't', limiter: lim(), fetch: async () => json({ pointsOfInterest: null }) })
  await assert.rejects(cNull.listBbox(box), AcHttpError)
  const cHtml = new AcClient({ userAgent: 't', limiter: lim(), fetch: async () => new Response('<html>busy</html>', { status: 200 }) })
  await assert.rejects(cHtml.listBbox(box), (e) => e instanceof AcHttpError && e.status === 502)
  const cOk = new AcClient({ userAgent: 't', limiter: lim(), fetch: async () => json({ pointsOfInterest: [] }) })
  assert.deepEqual(await cOk.listBbox(box), [])
})

test('clusters still unsplit at zoom 20 are reported, not dropped silently', async () => {
  const fetch = async () =>
    json({ pointsOfInterest: [entry('77', 'Marina', 38.5, -76.5, { poiCount: 2 })] })
  const c = new AcClient({ userAgent: 't', limiter: new RateLimiter(3, fastClock), fetch })
  const got = await c.listCell({ south: 38, north: 39, west: -77, east: -76 })
  assert.deepEqual(got.points, [])
  assert.equal(got.unresolved.length, 1)
  const b = got.unresolved[0]
  assert.ok(b.south < 38.5 && b.north > 38.5 && b.west < -76.5 && b.east > -76.5)
})

test('an aborted request ends at once', async () => {
  const ac = new AbortController()
  const fetch = (url, init) =>
    new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason)))
  const c = new AcClient({ userAgent: 't', limiter: new RateLimiter(3, fastClock), fetch })
  const p = c.getDetail('1', ac.signal)
  ac.abort(new Error('stopped'))
  await assert.rejects(p, /stopped/)
})
