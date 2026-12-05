'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const m = require('../plugin/ac/mapping')
const { FIELDS } = require('../plugin/ac/fields')
const { POI_TYPES } = require('../plugin/ac/types')
const rec = require('./fixtures/records')

test('normalize reads values by kind; Unknown, zero and UNK are absent', () => {
  const n = m.normalize(rec.marina())
  assert.equal(n.id, '900001')
  assert.equal(n.poiType, 'Marina')
  assert.equal(n.name, 'Example Harbour Marina')
  assert.equal(n.description, 'Sheltered basin.\nCall ahead.')
  const v = n.values
  assert.equal(v.fuelDiesel, 'Yes')
  assert.equal(v.fuelGasoline, 'No')
  assert.equal(v.fuelPropane, 'Nearby')
  assert.ok(!('fuelEthanolFree' in v), 'Unknown is absent')
  assert.equal(v.navApproachDepth, 3.048)
  assert.ok(!('navTideRange' in v), 'zero length is absent')
  assert.ok(!('navBridgeClearance' in v))
  assert.equal(v.navCurrent, 'Moderate')
  assert.equal(v.rating, 4.3)
  assert.equal(v.reviewCount, 12)
  assert.equal(v.dockTransientSlips, 20)
  assert.ok(!('dockTotalSlips' in v), 'zero count is absent')
  assert.equal(v.dockMaxLoa, 30.48)
  assert.ok(!('dockMaxBeam' in v))
  assert.equal(v.dockPrice, 3.5)
  assert.equal(v.dockPricing, 'PerFoot')
  assert.equal(v.dockCurrency, 'USD')
  assert.ok(!('dockFree' in v), 'false flag is absent')
  assert.ok(!('mooringCurrency' in v), 'UNK currency is absent')
  assert.ok(!('mooringPricing' in v))
  assert.ok(!('mooringPrice' in v))
  assert.equal(v.website, 'https://www.example.org')
  assert.ok(!('email' in v), 'empty text is absent')
  assert.equal(v.acUrl, 'https://activecaptain.garmin.com/en-US/pois/900001')
  assert.equal(v.navNotes, 'Follow the marked channel.', 'section-named prefix dropped')
  assert.equal(v.dockNotes, 'Shore power: 30 A and 50 A on all piers.')
})

test('lastModified is the newest section date, as RFC 3339 UTC', () => {
  const n = m.normalize(rec.marina())
  assert.equal(n.values.lastModified, '2025-06-01T08:00:00.000Z')
})

test('featuredReview and businessProgram never reach a waypoint', () => {
  const n = m.normalize(rec.marina())
  const all = new Set(FIELDS.map((f) => f.key))
  const wp = m.projectWaypoint(n, all)
  const text = JSON.stringify(wp)
  assert.ok(!text.includes('Lovely place'))
  assert.ok(!text.includes('Someone'))
  assert.ok(!text.includes('programTier'))
})

test('lengths in feet are converted to metres; unknown units are absent', () => {
  const r = rec.bridge()
  r.navigation.distanceUnit = 'Foot'
  r.navigation.bridgeHeight = 14
  assert.equal(m.normalize(r).values.navBridgeClearance, 4.267)
  r.navigation.distanceUnit = 'Furlong'
  assert.ok(!('navBridgeClearance' in m.normalize(r).values))
})

test('a rating without reviews is absent', () => {
  const r = rec.marina({ reviewSummary: { averageRating: 0, numberOfReviews: 0 } })
  assert.ok(!('rating' in m.normalize(r).values))
})

test('unsupported or unusable records are rejected', () => {
  assert.equal(m.normalize({}), undefined)
  assert.equal(m.normalize(rec.simple(1, 'Spaceport', 1, 1)), undefined)
  assert.equal(m.normalize(rec.simple(2, 'Marina', 0, 0)), undefined)
  assert.equal(m.normalize(rec.simple(3, 'Marina', 95, 1)), undefined)
  assert.equal(m.normalize(rec.simple('x9', 'Marina', 1, 1)), undefined)
})

test('projectWaypoint carries only switched-on fields, plus skIcon and readOnly', () => {
  const n = m.normalize(rec.marina())
  const wp = m.projectWaypoint(n, new Set(['fuelDiesel', 'rating', 'fuelEthanolFree']), '2025-07-01T00:00:00.000Z')
  assert.equal(wp.type, 'actcapt:marina')
  assert.equal(wp.name, 'Example Harbour Marina')
  assert.equal(wp.description, 'Sheltered basin.\nCall ahead.')
  assert.deepEqual(wp.feature.geometry, { type: 'Point', coordinates: [-76.5, 38.5] })
  assert.deepEqual(wp.feature.properties, { skIcon: 'marina', readOnly: true, rating: 4.3, fuelDiesel: 'Yes' })
  assert.equal(wp.timestamp, '2025-07-01T00:00:00.000Z')
})

test('ids: a stable UUID v4-shaped id per ActiveCaptain id', () => {
  const a = m.waypointId('123')
  assert.match(a, m.UUID_RE)
  // The exact pattern Signal K's href schemas use.
  assert.match(a, /^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-4[0-9A-Fa-f]{3}-[89ABab][0-9A-Fa-f]{3}-[0-9A-Fa-f]{12}$/)
  assert.equal(m.waypointId(123), a, 'number and string ids agree')
  // Pinned: changing the derivation would orphan every saved reference.
  assert.equal(a, '6f96363d-267f-48b6-8c5e-c0284b61f9b1')
  assert.notEqual(m.waypointId('124'), a)
  const many = new Set()
  for (let i = 0; i < 5000; i++) {
    const u = m.waypointId(i)
    assert.match(u, m.UUID_RE)
    many.add(u)
  }
  assert.equal(many.size, 5000)
  assert.ok(!m.UUID_RE.test('ac-123'))
})

test('enabledFieldKeys: defaults when unset; saved keys filtered to the type', () => {
  assert.deepEqual([...m.enabledFieldKeys('Bridge', undefined)].sort(), m.defaultFieldKeys('Bridge').sort())
  assert.deepEqual([...m.enabledFieldKeys('Bridge', ['vhfChannel', 'fuelDiesel'])], ['vhfChannel'])
  assert.deepEqual([...m.enabledFieldKeys('Marina', [])], [])
})

test('Lock records map with Lock defaults', () => {
  const n = m.normalize(rec.lock())
  const wp = m.projectWaypoint(n, m.enabledFieldKeys('Lock'))
  assert.equal(wp.type, 'actcapt:lock')
  assert.equal(wp.feature.properties.vhfChannel, '13')
  assert.equal(wp.feature.properties.phone, '+1 555 0199')
  assert.ok(wp.feature.properties.acUrl)
})

test('every default is a field the type can carry', () => {
  for (const f of FIELDS) for (const t of f.defaults) assert.ok(f.types.includes(t), `${f.key} default for ${t}`)
  for (const t of POI_TYPES) assert.ok(m.defaultFieldKeys(t).includes('acUrl'), `${t} has acUrl`)
})

// docs/field-catalogue.md is the authoritative list: the table must match it.
test('fields.ts matches docs/field-catalogue.md', () => {
  const doc = fs.readFileSync(path.join(__dirname, '..', 'docs', 'field-catalogue.md'), 'utf8')
  const KIND = {
    'Yes/No/Nearby': 'ynn',
    length: 'length',
    integer: 'count',
    price: 'price',
    rating: 'rating',
    text: 'text',
    enum: 'label',
    notes: 'notes',
    boolean: 'flag',
    'date-time': 'date',
    URL: 'url'
  }
  const rows = new Map()
  for (const line of doc.split('\n')) {
    const mm = /^\| `([^`]+)` \|/.exec(line)
    if (!mm) continue
    const c = line.split(' | ')
    const status = c[5].trim()
    if (status !== 'default' && status !== 'optional') continue
    const list = (s) => (s.trim() === '—' ? [] : s.split(',').map((x) => x.trim()))
    assert.equal(status, list(c[6]).length ? 'default' : 'optional', `${mm[1]} status follows "Default on for"`)
    rows.set(mm[1], {
      source: c[2].replace(/`/g, '').trim(),
      kind: KIND[c[3].trim()],
      category: c[4].trim() || undefined,
      defaults: list(c[6]).sort(),
      types: list(c[7]).sort()
    })
  }
  assert.equal(rows.size, FIELDS.length, 'same number of curatable fields')
  for (const f of FIELDS) {
    const r = rows.get(f.key)
    assert.ok(r, `${f.key} is in the catalogue`)
    assert.equal(r.source, `${f.acSection}.${f.acField}`, `${f.key} source`)
    assert.equal(r.kind, f.kind, `${f.key} kind`)
    assert.equal(r.category, f.category, `${f.key} category`)
    assert.deepEqual(r.defaults, [...f.defaults].sort(), `${f.key} defaults`)
    assert.deepEqual(r.types, [...f.types].sort(), `${f.key} types`)
  }
})

test('websites: only http(s), never another scheme', () => {
  const r = rec.marina()
  r.contact.website = 'javascript:alert(1)'
  assert.ok(!('website' in m.normalize(r).values))
  r.contact.website = 'HTTP://example.org/x'
  assert.equal(m.normalize(r).values.website, 'HTTP://example.org/x')
  r.contact.website = 'mailto:a@b.c'
  assert.ok(!('website' in m.normalize(r).values))
})

test('websites: a bare host with a port keeps its port', () => {
  const r = rec.marina()
  r.contact.website = 'www.example.org:8080/path'
  assert.equal(m.normalize(r).values.website, 'https://www.example.org:8080/path')
})
