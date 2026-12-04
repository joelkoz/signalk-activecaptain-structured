'use strict'
// Template views (RFC #3407 §1.7): what they name, and what they render.
//
// The renderer here follows §1.7 for the cases these views use: presence
// sections, `eq` in sections, `raw`, Markdown escaping and a unit suffix for
// quantities. It cannot print a boolean or a comparison (§1.7 prints Yes/No,
// while a section tests it), so a test checks the views never do. Hosts use
// the reference renderer.
const test = require('node:test')
const assert = require('node:assert/strict')
const Mustache = require('mustache')

const m = require('../plugin/ac/mapping')
const { FIELDS } = require('../plugin/ac/fields')
const { POI_TYPES } = require('../plugin/ac/types')
const { detailLayoutKeys, summaryLayoutKeys } = require('../plugin/ac/views')
const rec = require('./fixtures/records')

function mdEscape(s) {
  return String(s)
    .replace(/\r\n?|\n/g, ' ')
    .replace(/[\\`*_[\]<>|~&]/g, '\\$&')
    .replace(/^([>=])/, '\\$1')
    .replace(/^([#+-])(?=[ \t]|$)/, '\\$1')
    .replace(/^(\d+)([.)])(?=[ \t]|$)/, '$1\\$2')
}

function display(schema, v) {
  if (v === undefined || v === null || v === '') return ''
  if (schema.type === 'boolean') return v
  if (schema['x-sk-category']) return `${v} m`
  return String(v)
}

/** A lazy context resolving §1.7 tag names against one waypoint. */
function context(tpl, wp) {
  const props = tpl.schema.properties
  const bag = wp.feature.properties
  const shows = (v) => v !== '' && v !== false && v !== undefined
  const get = (key) => {
    if (key.includes(',')) return key.split(',').some((k) => shows(get(k.trim())))
    if (key.startsWith('@')) return ''
    const bar = key.indexOf('|')
    const name = bar < 0 ? key : key.slice(0, bar)
    const spec = bar < 0 ? '' : key.slice(bar + 1)
    const schema = props[name]
    if (!schema) return ''
    const v = bag[name]
    if (spec.startsWith('eq:')) return v !== undefined && String(v) === spec.slice(3)
    if (spec === 'raw') return v === undefined ? '' : String(v)
    return display(schema, v)
  }
  return new Proxy({}, { has: () => true, get: (_, k) => (typeof k === 'string' ? get(k) : undefined) })
}

function render(text, tpl, wp) {
  return Mustache.render(text, context(tpl, wp), {}, { escape: mdEscape })
}

/** Every tag name in a Mustache template, with the token types used. */
function tags(text) {
  const names = []
  const types = new Set()
  const all = []
  const walk = (tokens) => {
    for (const t of tokens) {
      if (t[0] !== 'text') {
        types.add(t[0])
        names.push(t[1])
        all.push([t[0], t[1]])
      }
      if (Array.isArray(t[4])) walk(t[4])
    }
  }
  walk(Mustache.parse(text))
  return { names, types, tokens: all }
}

/** Deepest section nesting in a parsed template. */
function depth(tokens, d = 0) {
  return tokens.reduce((max, t) => Math.max(max, Array.isArray(t[4]) ? depth(t[4], d + 1) : d), d)
}

const allFields = (t) => new Set(m.availableFields(t).map((d) => d.key))
const MODES = { default: (t) => m.enabledFieldKeys(t, undefined), all: allFields }

test('the detail layout places every curatable field exactly once', () => {
  const placed = detailLayoutKeys()
  assert.equal(new Set(placed).size, placed.length, 'no field placed twice')
  assert.deepEqual([...placed].sort(), FIELDS.map((d) => d.key).sort())
})

test('every summary field has a summary-view part', () => {
  const parts = new Set(summaryLayoutKeys())
  for (const keys of Object.values(m.SUMMARY)) for (const k of keys) assert.ok(parts.has(k), k)
})

for (const t of POI_TYPES) {
  for (const [mode, fields] of Object.entries(MODES)) {
    test(`${t} views (${mode} fields) name only declared fields and use plain Mustache`, () => {
      const tpl = m.buildTemplate(t, fields(t))
      for (const [name, view] of Object.entries(tpl.views ?? {})) {
        assert.ok(['detail', 'summary'].includes(name))
        assert.equal(typeof view.text, 'string')
        const { names, types, tokens } = tags(view.text)
        for (const type of types) assert.ok(['#', '^', '/', 'name', '&'].includes(type), `${name}: ${type} tag`)
        for (const [type, n] of tokens) {
          if (n.includes(',')) {
            // "any of several": section tags only, bare references only
            assert.ok(['#', '^', '/'].includes(type), `${t} ${name}: comma list ${n} outside a section`)
            assert.ok(!n.includes('|'), `${t} ${name}: comma list ${n} has a specifier`)
            continue
          }
          const [field, spec = ''] = n.split('|')
          if (type === '#' || type === '^') assert.match(spec, /^(|eq:.+)$/, `${t} ${name}: no format in section ${n}`)
          if (type === 'name' || type === '&') {
            assert.ok(!spec.startsWith('eq:'), `${t} ${name}: ${n} prints a comparison`)
            assert.notEqual(tpl.schema.properties[field]?.type, 'boolean', `${t} ${name}: ${n} prints a boolean`)
          }
        }
        for (const n of names.flatMap((n) => n.split(','))) {
          const bar = n.indexOf('|')
          const field = bar < 0 ? n : n.slice(0, bar)
          const spec = bar < 0 ? '' : n.slice(bar + 1)
          assert.ok(field in tpl.schema.properties, `${t} ${name}: ${n} is declared`)
          assert.match(field, /^[A-Za-z_][A-Za-z0-9_:-]*$/)
          assert.match(spec, /^(|raw|value|eq:.+)$/, `${t} ${name}: ${n} has a known specifier`)
        }
        // Mustache drops a line that holds only section tags and whitespace,
        // newline included; only the first line may (its loss is a leading
        // newline).
        view.text.split('\n').slice(1).forEach((line, i) => {
          assert.ok(!/^[ \t]*(\{\{[#^/][^}]*\}\}[ \t]*)+$/.test(line), `${t} ${name}: line ${i + 2} is section tags only`)
        })
      }
      for (const [name, view] of Object.entries(tpl.views ?? {})) {
        // Renderers may cap section nesting (the reference renderer at 64).
        assert.ok(depth(Mustache.parse(view.text)) <= 8, `${t} ${name}: nested deeper than 8`)
      }
      if (tpl.views?.detail) {
        const named = new Set(tags(tpl.views.detail.text).names.flatMap((n) => n.split(',')).map((n) => n.split('|')[0]))
        for (const k of Object.keys(tpl.schema.properties)) assert.ok(named.has(k), `${t}: ${k} is shown`)
      }
    })
  }
}

test('simple templates get a detail view and no summary view', () => {
  for (const t of ['Hazard', 'Inlet', 'BoatRamp', 'Ferry', 'Dam']) {
    const tpl = m.buildTemplate(t, m.enabledFieldKeys(t, undefined))
    assert.ok(tpl.views?.detail, `${t} detail`)
    assert.equal(tpl.views.summary, undefined, `${t} summary`)
  }
  for (const t of Object.keys(m.SUMMARY)) {
    assert.ok(m.buildTemplate(t, m.enabledFieldKeys(t, undefined)).views?.summary, `${t} summary`)
  }
})

test('a template with no fields switched on has no views', () => {
  assert.equal(m.buildTemplate('Marina', new Set()).views, undefined)
})

function marinaView(over) {
  const tpl = m.buildTemplate('Marina', allFields('Marina'))
  const n = m.normalize(rec.marina(over))
  return { tpl, out: render(tpl.views.detail.text, tpl, m.projectWaypoint(n, allFields('Marina'))) }
}

test('the marina detail view renders a rating line, one table, notes and a footer', () => {
  const { out } = marinaView()
  const blocks = out.trim().split('\n\n')
  assert.equal(blocks[0], '★ 4.3 · 12 reviews')
  const table = blocks[1].split('\n')
  assert.deepEqual(table.slice(0, 2), ['| | |', '|---|---|'])
  for (const row of table.slice(2)) assert.match(row, /^\| [^|]+ \| /, row)
  assert.ok(table.includes('| Approach depth | 3.048 m |'))
  assert.ok(table.includes('| Current | Moderate |'))
  assert.ok(table.includes('| Website | [https://www.example.org](<https://www.example.org>) |'))
  assert.ok(table.includes('| Address | 1 Dock Street, Harbourtown, US'), 'address joined, no stray commas')
  assert.ok(table.includes('| Fuel | ✓ Diesel ✗ Gasoline ✓ Propane (nearby) '), 'Yes, No and Nearby marks')
  assert.ok(table.includes('| Transient dockage | 3.5 USD per foot as of 2025-02-01T00:00:00.000Z'))
  assert.ok(table.includes('| Shore power | ✓ 30 A ✓ 50 A '))
  assert.ok(table.includes('| Moorings | ✗ Available '))
  assert.ok(!table.some((r) => r.startsWith('| Mooring |')), 'no price: no mooring price row')
  assert.equal(blocks[2], '**Navigation:** Follow the marked channel.')
  assert.equal(blocks[3], '**Fuel:** Fuel dock at the end of B pier.')
  assert.match(blocks.at(-1), /^\[ActiveCaptain page\]\(<https:\/\/activecaptain\.garmin\.com\/en-US\/pois\/900001>\) · updated /)
  assert.ok(!/\n\n\n/.test(out), 'no stray blank lines')
})

test('an unknown pricing code is shown as given; a known one is spelled out', () => {
  assert.match(marinaView().out, /3\.5 USD per foot/)
  const out = marinaView({ dockage: { ...rec.marina().dockage, pricingOption: 'PerNight' } }).out
  assert.match(out, /3\.5 USD \(PerNight\)/)
})

test('a business with pricing but no price still shows it', () => {
  const fields = allFields('Business')
  const tpl = m.buildTemplate('Business', fields)
  const n = m.normalize({
    ...rec.simple(900020, 'Business', 10, 20),
    dockage: { id: 900020, currency: 'EUR', pricingOption: 'PerMeter', distanceUnit: 'Meter' }
  })
  const out = render(tpl.views.detail.text, tpl, m.projectWaypoint(n, fields))
  assert.ok(out.includes('\n| Transient dockage | EUR per metre'), out)
})

test('a price date alone shows no price row', () => {
  const fields = allFields('Marina')
  const tpl = m.buildTemplate('Marina', fields)
  const n = m.normalize({
    ...rec.simple(900021, 'Marina', 10, 20),
    dockage: { id: 900021, priceDate: '2025-02-01T00:00:00', distanceUnit: 'Meter' }
  })
  const out = render(tpl.views.detail.text, tpl, m.projectWaypoint(n, fields))
  assert.ok(!out.includes('|') && !out.includes('as of'), out)
})

test('a missing first part keeps the blank line before its block', () => {
  const fields = allFields('Marina')
  const tpl = m.buildTemplate('Marina', fields)
  const wp = m.projectWaypoint(m.normalize(rec.marina()), fields)
  delete wp.feature.properties.acUrl
  const out = render(tpl.views.detail.text, tpl, wp)
  assert.match(out, /\n\nupdated [^\n]+$/, 'footer is its own paragraph')
})

test('a point with nothing for the table renders no table and no blank lines', () => {
  const tpl = m.buildTemplate('Marina', allFields('Marina'))
  const n = m.normalize(rec.simple(900010, 'Marina', 10, 20))
  const out = render(tpl.views.detail.text, tpl, m.projectWaypoint(n, allFields('Marina')))
  assert.ok(!out.includes('|'), out)
  assert.deepEqual(out.trim().split('\n\n').length, 2, 'rating line and footer')
  assert.match(out.trim(), /^★ 3 · 1 review\n\n\[ActiveCaptain page\]/)
})

test('summary views join only the parts shown', () => {
  const bridgeTpl = m.buildTemplate('Bridge', m.enabledFieldKeys('Bridge', undefined))
  const b = m.projectWaypoint(m.normalize(rec.bridge()), m.enabledFieldKeys('Bridge', undefined))
  assert.equal(render(bridgeTpl.views.summary.text, bridgeTpl, b), 'Clearance 4.267 m · Opening · VHF 13')

  const marinaTpl = m.buildTemplate('Marina', m.enabledFieldKeys('Marina', undefined))
  const noRating = rec.marina({ reviewSummary: { averageRating: 0, numberOfReviews: 0 } })
  const wp = m.projectWaypoint(m.normalize(noRating), m.enabledFieldKeys('Marina', undefined))
  assert.equal(render(marinaTpl.views.summary.text, marinaTpl, wp), 'Diesel · LOA 30.48 m · Approach 3.048 m · VHF 09,16')

  const lockTpl = m.buildTemplate('Lock', m.enabledFieldKeys('Lock', undefined))
  const l = m.projectWaypoint(m.normalize(rec.lock({ contact: { id: 1, phone: '+1 555 0199' } })), m.enabledFieldKeys('Lock', undefined))
  assert.equal(render(lockTpl.views.summary.text, lockTpl, l), '+1 555 0199')
})

test('a CR inside an address renders on one table row', () => {
  const contact = { ...rec.marina().contact, addressStreet: '1 Dock Street\rPO Box 2' }
  const { out } = marinaView({ contact })
  assert.ok(out.includes('| Address | 1 Dock Street PO Box 2, Harbourtown, US'), out)
})

test('text fields store a bare CR or CRLF as a newline', () => {
  const contact = { ...rec.marina().contact, addressStreet: '1 Dock Street\rPO Box 2', phone: 'a\r\nb' }
  const n = m.normalize(rec.marina({ contact }))
  assert.equal(n.values.addressStreet, '1 Dock Street\nPO Box 2')
  assert.equal(n.values.phone, 'a\nb')
})
