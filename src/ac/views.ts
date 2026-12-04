// Template views (RFC #3407 §1.7): Mustache text rendered as GitHub-Flavored
// Markdown by the client.
//
// Views are generated from the fields a template declares, so a view never
// names a field that curation switched off. The layout below places every
// curatable field once (a test checks it).
//
// Mustache drops the whitespace, newline included, of a line that holds only
// section tags. So every newline here STARTS a piece of content: the line it
// ends already holds text, and nothing is lost. A block starts with "\n\n"
// (a blank line before it); a table row starts with "\n". A GFM row needs no
// closing pipe, so the rows built from several parts (marks, address, price)
// leave it out.

import { FIELD_BY_KEY } from './fields'

export interface TemplateView {
  text: string
}

export interface TemplateViews {
  detail?: TemplateView
  summary?: TemplateView
}

// ---- Mustache helpers ----

function sec(cond: string, body: string): string {
  return `{{#${cond}}}${body}{{/${cond}}}`
}

function inv(cond: string, body: string): string {
  return `{{^${cond}}}${body}{{/${cond}}}`
}

/**
 * Bare references merge into one comma list, a section shown when any of them
 * has a value (§1.7 "any of several"). Comparisons cannot join a list and
 * stay separate.
 */
function merge(conds: readonly string[]): string[] {
  const bare = [...new Set(conds.filter((c) => !c.includes('|')))]
  const cmp = conds.filter((c) => c.includes('|'))
  return bare.length ? [bare.join(','), ...cmp] : cmp
}

/** `body` once when any of `conds` holds. */
function anyOf(conds: readonly string[], body: string): string {
  const chain = (cs: readonly string[]): string => {
    if (!cs.length) return ''
    const [first, ...rest] = cs
    return sec(first, body) + (rest.length ? inv(first, chain(rest)) : '')
  }
  return chain(merge(conds))
}

/** `body` when none of `conds` holds. */
function noneOf(conds: readonly string[], body: string): string {
  return merge(conds).reduceRight((acc, c) => inv(c, acc), body)
}

interface Part {
  /** Section key that shows the part. */
  cond: string
  text: string
}

/**
 * Parts joined by `sep`, with a separator only between parts shown. `lead`
 * goes before the first part shown (a block's "\n\n"); it sits in that
 * part's own section, next to its text, so no source line is tags only.
 */
function join(parts: readonly Part[], sep: string, lead = ''): string {
  return parts
    .map((p, i) => {
      const before = parts.slice(0, i).map((q) => q.cond)
      return sec(p.cond, (lead ? noneOf(before, lead) : '') + anyOf(before, sep) + p.text)
    })
    .join('')
}

// ---- detail layout ----

type Row =
  | { kind: 'value'; label: string; key: string }
  /** Yes/No/Nearby and flag fields as ✓ / ✗ marks in one cell. */
  | { kind: 'marks'; label: string; items: readonly [key: string, label: string][] }
  | { kind: 'price'; label: string; price: string; currency: string; pricing: string; date: string }
  | { kind: 'address'; label: string; keys: readonly string[] }
  | { kind: 'link'; label: string; key: string; scheme?: 'mailto:' }

/** Table rows, in display order. */
const ROWS: readonly Row[] = [
  { kind: 'value', label: 'Approach depth', key: 'navApproachDepth' },
  { kind: 'value', label: 'Tide range', key: 'navTideRange' },
  { kind: 'value', label: 'Current', key: 'navCurrent' },
  { kind: 'value', label: 'Bridge clearance', key: 'navBridgeClearance' },
  { kind: 'value', label: 'Fixed bridge', key: 'navFixedBridge' },
  { kind: 'value', label: 'VHF', key: 'vhfChannel' },
  { kind: 'value', label: 'Phone', key: 'phone' },
  { kind: 'value', label: 'After hours', key: 'phoneAfterHours' },
  { kind: 'link', label: 'Email', key: 'email', scheme: 'mailto:' },
  { kind: 'link', label: 'Website', key: 'website' },
  {
    kind: 'address',
    label: 'Address',
    keys: ['addressStreet', 'addressCity', 'addressState', 'addressPostcode', 'addressCountry']
  },
  {
    kind: 'marks',
    label: 'Fuel',
    items: [
      ['fuelDiesel', 'Diesel'],
      ['fuelGasoline', 'Gasoline'],
      ['fuelEthanolFree', 'Ethanol-free'],
      ['fuelPropane', 'Propane'],
      ['fuelElectric', 'Electric charging']
    ]
  },
  { kind: 'value', label: 'Transient slips', key: 'dockTransientSlips' },
  { kind: 'value', label: 'Total slips', key: 'dockTotalSlips' },
  { kind: 'value', label: 'Max LOA', key: 'dockMaxLoa' },
  { kind: 'value', label: 'Max beam', key: 'dockMaxBeam' },
  {
    kind: 'price',
    label: 'Transient dockage',
    price: 'dockPrice',
    currency: 'dockCurrency',
    pricing: 'dockPricing',
    date: 'dockPriceDate'
  },
  {
    kind: 'marks',
    label: 'Shore power',
    items: [
      ['dockPower16A', '16 A'],
      ['dockPower30A', '30 A'],
      ['dockPower32A', '32 A'],
      ['dockPower50A', '50 A'],
      ['dockPower63A', '63/64 A'],
      ['dockPower100A', '100 A'],
      ['dockPower200A', '200 A']
    ]
  },
  {
    kind: 'marks',
    label: 'Docks',
    items: [
      ['dockFloating', 'Floating'],
      ['dockFixed', 'Fixed'],
      ['dockAlongside', 'Alongside / T-head'],
      ['dockQuay', 'Wharf / quay'],
      ['dockConcrete', 'Concrete'],
      ['dockWood', 'Wood'],
      ['dockOther', 'Other']
    ]
  },
  {
    kind: 'marks',
    label: 'Dockage',
    items: [
      ['dockFree', 'Free'],
      ['dockLiveaboard', 'Liveaboards'],
      ['dockSecureAccess', 'Secure access'],
      ['dockSecurityPatrol', 'Security patrol'],
      ['dockAccessible', 'Disability access'],
      ['dockCableTv', 'Cable TV'],
      ['dockPhoneHookup', 'Phone hookup']
    ]
  },
  {
    kind: 'marks',
    label: 'Moorings',
    items: [
      ['mooringAvailable', 'Available'],
      ['mooringFree', 'Free'],
      ['mooringDinghyDock', 'Dinghy dock'],
      ['mooringLaunch', 'Launch service'],
      ['mooringLiveaboard', 'Liveaboards']
    ]
  },
  { kind: 'value', label: 'Transient moorings', key: 'mooringTransient' },
  { kind: 'value', label: 'Total moorings', key: 'mooringTotal' },
  {
    kind: 'price',
    label: 'Mooring',
    price: 'mooringPrice',
    currency: 'mooringCurrency',
    pricing: 'mooringPricing',
    date: 'mooringPriceDate'
  },
  {
    kind: 'marks',
    label: 'Amenities',
    items: [
      ['amenWater', 'Water'],
      ['amenRestrooms', 'Restrooms'],
      ['amenShowers', 'Showers'],
      ['amenLaundry', 'Laundry'],
      ['amenTrash', 'Trash'],
      ['amenWifi', 'Wi-Fi'],
      ['amenPets', 'Pets'],
      ['amenRestaurant', 'Restaurant'],
      ['amenBar', 'Bar'],
      ['amenLodging', 'Lodging'],
      ['amenCourtesyCar', 'Courtesy car'],
      ['amenTransport', 'Transportation'],
      ['amenBoatRamp', 'Boat ramp'],
      ['amenCellReception', 'Cell reception']
    ]
  },
  {
    kind: 'marks',
    label: 'Retail',
    items: [
      ['shopGrocery', 'Groceries'],
      ['shopIce', 'Ice'],
      ['shopChandlery', 'Chandlery'],
      ['shopHardware', 'Hardware'],
      ['shopFishing', 'Fishing supplies']
    ]
  },
  {
    kind: 'marks',
    label: 'Services',
    items: [
      ['svcPumpOut', 'Pump-out'],
      ['svcHaulOut', 'Haul-out'],
      ['svcRepair', 'Repairs'],
      ['svcMechanical', 'Mechanical'],
      ['svcDieselEngines', 'Diesel engines'],
      ['svcGasEngines', 'Gasoline engines'],
      ['svcElectronics', 'Electronics'],
      ['svcTowing', 'Towing'],
      ['svcSalvage', 'Rescue and salvage'],
      ['svcStorage', 'Storage'],
      ['svcSailsRigging', 'Sails and rigging'],
      ['svcBottomPaint', 'Bottom painting'],
      ['svcFiberglass', 'Fiberglass'],
      ['svcWelding', 'Welding'],
      ['svcPropeller', 'Propellers'],
      ['svcPlumbing', 'Plumbing'],
      ['svcHvac', 'Marine HVAC'],
      ['svcCanvas', 'Canvas and upholstery'],
      ['svcCarpentry', 'Carpentry'],
      ['svcPaint', 'Paint'],
      ['svcWashWax', 'Wash and wax'],
      ['svcSurveyors', 'Surveyors'],
      ['svcBrokers', 'Boat brokers'],
      ['svcCharter', 'Charter'],
      ['svcWaterTaxi', 'Water taxi']
    ]
  },
  {
    kind: 'marks',
    label: 'Business',
    items: [
      ['bizSeasonal', 'Seasonal'],
      ['bizPublic', 'Open to the public'],
      ['bizCards', 'Cards'],
      ['bizCash', 'Cash'],
      ['bizCheques', 'Cheques']
    ]
  }
]

/** Section notes, shown as paragraphs after the table. */
const NOTES: readonly [key: string, label: string][] = [
  ['navNotes', 'Navigation'],
  ['fuelNotes', 'Fuel'],
  ['dockNotes', 'Dockage'],
  ['mooringNotes', 'Moorings'],
  ['amenNotes', 'Amenities'],
  ['shopNotes', 'Retail'],
  ['svcNotes', 'Services'],
  ['bizNotes', 'Business']
]

/** Readable forms of ActiveCaptain's pricing codes. */
const PRICING: readonly [code: string, text: string][] = [
  ['PerFoot', 'per foot'],
  ['PerMeter', 'per metre'],
  ['FlatRate', 'flat rate']
]

/** Every field key the detail view can place (for the coverage test). */
export function detailLayoutKeys(): string[] {
  const keys = ['rating', 'reviewCount', 'acUrl', 'lastModified', ...NOTES.map(([k]) => k)]
  for (const r of ROWS) {
    if (r.kind === 'value' || r.kind === 'link') keys.push(r.key)
    else if (r.kind === 'marks') keys.push(...r.items.map(([k]) => k))
    else if (r.kind === 'price') keys.push(r.price, r.currency, r.pricing, r.date)
    else keys.push(...r.keys)
  }
  return keys
}

/** One ✓ / ✗ mark: Yes and Nearby are ✓, No is ✗; a flag is ✓ when true. */
function mark(key: string, label: string): { conds: string[]; text: string } {
  if (FIELD_BY_KEY.get(key)?.kind === 'flag') return { conds: [key], text: sec(key, `✓ ${label} `) }
  return {
    conds: [key],
    text:
      sec(`${key}|eq:Yes`, `✓ ${label} `) +
      sec(`${key}|eq:Nearby`, `✓ ${label} (nearby) `) +
      sec(`${key}|eq:No`, `✗ ${label} `)
  }
}

/** A table row's section conditions and text (starting with "\n"). */
function renderRow(r: Row, has: (k: string) => boolean): { conds: string[]; text: string } | undefined {
  switch (r.kind) {
    case 'value':
      return has(r.key) ? { conds: [r.key], text: sec(r.key, `\n| ${r.label} | {{${r.key}}} |`) } : undefined
    case 'link': {
      if (!has(r.key)) return undefined
      const href = `${r.scheme ?? ''}{{${r.key}|raw}}`
      return { conds: [r.key], text: sec(r.key, `\n| ${r.label} | [{{${r.key}}}](<${href}>) |`) }
    }
    case 'address': {
      const keys = r.keys.filter(has)
      if (!keys.length) return undefined
      const body = join(
        keys.map((k) => ({ cond: k, text: `{{${k}}}` })),
        ', '
      )
      return { conds: keys, text: anyOf(keys, `\n| ${r.label} | `) + body }
    }
    case 'marks': {
      const marks = r.items.filter(([k]) => has(k)).map(([k, l]) => mark(k, l))
      if (!marks.length) return undefined
      const conds = marks.flatMap((m) => m.conds)
      return {
        conds,
        text: anyOf(conds, `\n| ${r.label} | `) + marks.map((m) => m.text).join('')
      }
    }
    case 'price': {
      // shown when its price, currency or pricing has a value (Business
      // records carry currency and pricing without a price)
      const parts: Part[] = []
      if (has(r.price)) parts.push({ cond: r.price, text: `{{${r.price}}}` })
      if (has(r.currency)) parts.push({ cond: r.currency, text: `{{${r.currency}}}` })
      if (has(r.pricing)) {
        const eqs = PRICING.map(([code]) => `${r.pricing}|eq:${code}`)
        const known = PRICING.map(([code, text]) => sec(`${r.pricing}|eq:${code}`, text)).join('')
        parts.push({ cond: r.pricing, text: known + noneOf(eqs, `({{${r.pricing}}})`) })
      }
      if (!parts.length) return undefined
      // a date alone says nothing: it shows only with one of the others
      const conds = parts.map((p) => p.cond)
      if (has(r.date)) parts.push({ cond: r.date, text: anyOf(conds, `as of {{${r.date}}}`) })
      return { conds, text: anyOf(conds, `\n| ${r.label} | `) + join(parts, ' ') }
    }
  }
}

function detailText(has: (k: string) => boolean): string {
  const blocks: string[] = []

  // ★ rating and review count, one line
  const head: Part[] = []
  if (has('rating')) head.push({ cond: 'rating', text: '★ {{rating}}' })
  if (has('reviewCount')) {
    head.push({
      cond: 'reviewCount',
      text: sec('reviewCount|eq:1', '1 review') + inv('reviewCount|eq:1', '{{reviewCount}} reviews')
    })
  }
  if (head.length) blocks.push(join(head, ' · ', '\n\n'))

  // the table: a header only when a row shows
  const rows = ROWS.map((r) => renderRow(r, has)).filter((r) => r !== undefined)
  if (rows.length) {
    const conds = rows.flatMap((r) => r.conds)
    blocks.push(anyOf(conds, '\n\n| | |\n|---|---|') + rows.map((r) => r.text).join(''))
  }

  // notes keep their paragraphs: they are Markdown-ish community text, like
  // the description the client already renders
  for (const [key, label] of NOTES) {
    if (has(key)) blocks.push(sec(key, `\n\n**${label}:** {{{${key}}}}`))
  }

  // footer: the ActiveCaptain page and when it last changed
  const foot: Part[] = []
  if (has('acUrl')) foot.push({ cond: 'acUrl', text: '[ActiveCaptain page](<{{acUrl|raw}}>)' })
  if (has('lastModified')) foot.push({ cond: 'lastModified', text: 'updated {{lastModified}}' })
  if (foot.length) blocks.push(join(foot, ' · ', '\n\n'))

  return blocks.join('')
}

// ---- summary ----

/** Summary-line parts per field (the template's `summary` list, labelled). */
const SUMMARY_PARTS: Record<string, readonly Part[]> = {
  rating: [{ cond: 'rating', text: '★ {{rating}}' }],
  fuelDiesel: [
    { cond: 'fuelDiesel|eq:Yes', text: 'Diesel' },
    { cond: 'fuelDiesel|eq:Nearby', text: 'Diesel nearby' }
  ],
  dockMaxLoa: [{ cond: 'dockMaxLoa', text: 'LOA {{dockMaxLoa}}' }],
  navApproachDepth: [{ cond: 'navApproachDepth', text: 'Approach {{navApproachDepth}}' }],
  navTideRange: [{ cond: 'navTideRange', text: 'Tide {{navTideRange}}' }],
  navBridgeClearance: [{ cond: 'navBridgeClearance', text: 'Clearance {{navBridgeClearance}}' }],
  navFixedBridge: [
    { cond: 'navFixedBridge|eq:Yes', text: 'Fixed' },
    { cond: 'navFixedBridge|eq:No', text: 'Opening' }
  ],
  vhfChannel: [{ cond: 'vhfChannel', text: 'VHF {{vhfChannel}}' }],
  phone: [{ cond: 'phone', text: '{{phone}}' }]
}

/** Field keys a summary view can show (for the coverage test). */
export function summaryLayoutKeys(): string[] {
  return Object.keys(SUMMARY_PARTS)
}

/**
 * A template's views. `fields` are the keys its schema declares; `summary`
 * is its summary field list. Views that would be empty are left out.
 */
export function buildViews(fields: ReadonlySet<string>, summary: readonly string[]): TemplateViews | undefined {
  const has = (k: string): boolean => fields.has(k)
  const views: TemplateViews = {}
  const detail = detailText(has)
  if (detail) views.detail = { text: detail }
  const parts = summary.filter(has).flatMap((k) => SUMMARY_PARTS[k] ?? [])
  if (parts.length) views.summary = { text: join(parts, ' · ') }
  return views.detail || views.summary ? views : undefined
}
