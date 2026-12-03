'use strict'
// Each template conforms to the Structured Resources RFC (SignalK/signalk-server#3407).
const test = require('node:test')
const assert = require('node:assert/strict')

const m = require('../plugin/ac/mapping')
const { POI_TYPES } = require('../plugin/ac/types')

const RESERVED = /^sk[A-Z]/

for (const t of POI_TYPES) {
  test(`template ${t} conforms to the RFC`, () => {
    const tpl = m.buildTemplate(t, m.enabledFieldKeys(t))
    assert.equal(tpl.resourceType, 'waypoints')
    assert.equal(tpl.id, `actcapt:${t.toLowerCase()}`)
    assert.equal(m.templateKey(t), `waypoints:${tpl.id}`)
    assert.ok(tpl.name)
    assert.equal(tpl.schema.type, 'object')
    assert.ok(!('additionalProperties' in tpl.schema))
    assert.equal(tpl.icon, t.toLowerCase())
    assert.deepEqual(tpl.icons, [t.toLowerCase()])
    assert.equal(tpl.includeDescription, true)
    assert.equal(tpl.userCreatable, false)
    for (const [k, s] of Object.entries(tpl.schema.properties)) {
      assert.ok(!RESERVED.test(k) && k !== 'readOnly' && k !== 'coordinatesMeta', `${k} is not reserved`)
      assert.ok(!k.includes(':'), `${k} has no colon`)
      assert.equal(s.readOnly, true, `${k} readOnly`)
      assert.ok(s.title, `${k} has a title`)
      if ('x-sk-category' in s) {
        assert.equal(s.type, 'number', `${k}: x-sk-category only on numbers`)
        assert.ok(['depth', 'length'].includes(s['x-sk-category']))
      }
    }
    for (const k of tpl.summary ?? []) assert.ok(k in tpl.schema.properties, `summary ${k} is a field`)
  })
}

test('curation changes the schema and the bag together', () => {
  const rec = require('./fixtures/records').marina()
  const n = m.normalize(rec)
  const enabled = new Set(['fuelDiesel', 'dockMaxLoa'])
  const tpl = m.buildTemplate('Marina', enabled)
  const wp = m.projectWaypoint(n, enabled)
  assert.deepEqual(Object.keys(tpl.schema.properties).sort(), ['dockMaxLoa', 'fuelDiesel'])
  const bagFields = Object.keys(wp.feature.properties).filter((k) => k !== 'skIcon' && k !== 'readOnly')
  for (const k of bagFields) assert.ok(k in tpl.schema.properties)
  assert.deepEqual(tpl.summary, ['fuelDiesel', 'dockMaxLoa'])
})

test('a template with no summary fields switched on has no summary', () => {
  const tpl = m.buildTemplate('Marina', new Set(['acUrl']))
  assert.ok(!('summary' in tpl))
})

test('length fields carry their unit category', () => {
  const tpl = m.buildTemplate('Bridge', new Set(['navBridgeClearance', 'navApproachDepth']))
  assert.equal(tpl.schema.properties.navBridgeClearance['x-sk-category'], 'length')
  assert.equal(tpl.schema.properties.navApproachDepth['x-sk-category'], 'depth')
})
