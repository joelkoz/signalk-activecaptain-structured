'use strict'
// Opt-in live smoke test against the real ActiveCaptain API (CI never runs
// it): one cell list and one detail call, then the mapping on the result.
const test = require('node:test')
const assert = require('node:assert/strict')

const { AcClient } = require('../plugin/ac/client')
const { RateLimiter } = require('../plugin/engine/rate')
const { normalize, projectWaypoint, enabledFieldKeys } = require('../plugin/ac/mapping')

test('list a cell and fetch one detail', { timeout: 120_000 }, async () => {
  const client = new AcClient({ userAgent: 'signalk-activecaptain-structured/test-live', limiter: new RateLimiter(1) })
  // A busy 1° cell (Chesapeake Bay, Annapolis).
  const listed = await client.listCell({ south: 38, north: 39, west: -77, east: -76 })
  assert.ok(listed.length > 100, `listed ${listed.length}`)
  const marina = listed.find((p) => p.poiType === 'Marina')
  assert.ok(marina)
  const raw = await client.getDetail(marina.id)
  const n = normalize(raw)
  assert.equal(n.id, marina.id)
  const wp = projectWaypoint(n, enabledFieldKeys('Marina'))
  assert.equal(wp.type, 'actcapt:marina')
  assert.ok(Object.keys(wp.feature.properties).length > 3)
  console.log(`listed ${listed.length} in ${client.requests - 1} list calls; ${n.name}: ${Object.keys(wp.feature.properties).length} properties`)
})
