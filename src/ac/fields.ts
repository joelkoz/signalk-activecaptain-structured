// The curatable ActiveCaptain fields, in display order.
//
// This table must match docs/field-catalogue.md (test/mapping.test.js checks
// key, source, kind, unit category and per-template defaults). Root members
// (name, description, type, position) and excluded fields are handled in
// mapping.ts and are not listed here.

import type { PoiType } from './types'

/** How a raw ActiveCaptain value is read and typed. */
export type FieldKind =
  | 'ynn' // "Yes" | "No" | "Nearby"; "Unknown" is absent
  | 'length' // metres; 0 is "not given" and absent
  | 'count' // integer; 0 is "not given" and absent
  | 'price' // number; 0 is "not given" and absent
  | 'rating' // 0–5; absent when there are no reviews
  | 'text' // string; empty is absent
  | 'label' // string code (e.g. "PerFoot"); "Unknown" is absent
  | 'notes' // section notes, joined into one text
  | 'flag' // boolean; only `true` is served (ActiveCaptain defaults to false)
  | 'date' // RFC 3339 date-time
  | 'url' // URI

/** Display group in the web app (the waypoint's "section"). */
export type FieldSection =
  | 'identity'
  | 'reviews'
  | 'navigation'
  | 'contact'
  | 'fuel'
  | 'dockage'
  | 'mooring'
  | 'amenity'
  | 'retail'
  | 'services'
  | 'business'

export interface FieldDef {
  /** Property name in feature.properties. */
  key: string
  title: string
  section: FieldSection
  /** Source section and member in the ActiveCaptain detail record. */
  acSection: string
  acField: string
  kind: FieldKind
  /** Unit Preferences category for quantities (values in its base unit). */
  category?: 'depth' | 'length'
  /** POI types whose template has this field on by default. */
  defaults: readonly PoiType[]
  /** POI types whose records carry this field (curation offers it there). */
  types: readonly PoiType[]
}

function f(
  key: string,
  title: string,
  section: FieldSection,
  acSection: string,
  acField: string,
  kind: FieldKind,
  category: 'depth' | 'length' | undefined,
  defaults: PoiType[],
  types: PoiType[]
): FieldDef {
  const d: FieldDef = { key, title, section, acSection, acField, kind, defaults, types }
  if (category) d.category = category
  return d
}

export const SECTION_TITLES: Record<FieldSection, string> = {
  identity: 'Identity',
  reviews: 'Reviews',
  navigation: 'Navigation',
  contact: 'Contact',
  fuel: 'Fuel',
  dockage: 'Dockage',
  mooring: 'Moorings',
  amenity: 'Amenities',
  retail: 'Retail',
  services: 'Services',
  business: 'Business'
}

export const FIELDS: readonly FieldDef[] = [
  f('lastModified', "Last updated on ActiveCaptain", 'identity', 'pointOfInterest', 'dateLastModified', 'date', undefined, ['Marina', 'Anchorage', 'Business', 'Bridge', 'Hazard', 'Inlet', 'BoatRamp', 'Ferry', 'Dam', 'Lock'], ['Marina', 'Anchorage', 'Business', 'Bridge', 'Hazard', 'Inlet', 'BoatRamp', 'Ferry', 'Dam', 'Lock']),
  f('acUrl', "ActiveCaptain page", 'identity', 'pointOfInterest', 'id', 'url', undefined, ['Marina', 'Anchorage', 'Business', 'Bridge', 'Hazard', 'Inlet', 'BoatRamp', 'Ferry', 'Dam', 'Lock'], ['Marina', 'Anchorage', 'Business', 'Bridge', 'Hazard', 'Inlet', 'BoatRamp', 'Ferry', 'Dam', 'Lock']),
  f('rating', "Rating (0–5)", 'reviews', 'reviewSummary', 'averageRating', 'rating', undefined, ['Marina', 'Anchorage', 'Business'], ['Marina', 'Anchorage', 'Business', 'Bridge', 'Hazard', 'Inlet', 'BoatRamp', 'Ferry']),
  f('reviewCount', "Number of reviews", 'reviews', 'reviewSummary', 'numberOfReviews', 'count', undefined, ['Marina', 'Anchorage', 'Business'], ['Marina', 'Anchorage', 'Business', 'Bridge', 'Hazard', 'Inlet', 'BoatRamp', 'Ferry']),
  f('navApproachDepth', "Approach depth", 'navigation', 'navigation', 'depthApproach', 'length', "depth", ['Marina', 'Bridge'], ['Marina', 'Bridge']),
  f('navTideRange', "Tide range", 'navigation', 'navigation', 'tide', 'length', "depth", ['Marina', 'Anchorage', 'Bridge'], ['Marina', 'Anchorage', 'Bridge']),
  f('navCurrent', "Current", 'navigation', 'navigation', 'current', 'label', undefined, ['Marina', 'Anchorage', 'Business', 'Bridge'], ['Marina', 'Anchorage', 'Business', 'Bridge']),
  f('navBridgeClearance', "Bridge clearance", 'navigation', 'navigation', 'bridgeHeight', 'length', "length", ['Marina', 'Anchorage', 'Bridge'], ['Marina', 'Anchorage', 'Bridge']),
  f('navFixedBridge', "Fixed bridge", 'navigation', 'navigation', 'fixedBridge', 'ynn', undefined, ['Marina', 'Anchorage', 'Business', 'Bridge'], ['Marina', 'Anchorage', 'Business', 'Bridge']),
  f('navNotes', "Navigation notes", 'navigation', 'navigation', 'notes', 'notes', undefined, ['Marina', 'Anchorage', 'Business', 'Bridge'], ['Marina', 'Anchorage', 'Business', 'Bridge']),
  f('vhfChannel', "VHF channel", 'contact', 'contact', 'vhfChannel', 'text', undefined, ['Marina', 'Business', 'Bridge', 'Lock'], ['Marina', 'Business', 'Bridge', 'Lock']),
  f('phone', "Phone", 'contact', 'contact', 'phone', 'text', undefined, ['Marina', 'Business', 'Bridge', 'Lock'], ['Marina', 'Business', 'Bridge', 'Lock']),
  f('phoneAfterHours', "After-hours contact", 'contact', 'contact', 'afterHourContact', 'text', undefined, ['Marina', 'Business', 'Bridge', 'Lock'], ['Marina', 'Business', 'Bridge', 'Lock']),
  f('email', "Email", 'contact', 'contact', 'email', 'text', undefined, ['Marina', 'Business'], ['Marina', 'Business', 'Bridge', 'Lock']),
  f('website', "Website", 'contact', 'contact', 'website', 'url', undefined, ['Marina', 'Business'], ['Marina', 'Business', 'Bridge', 'Lock']),
  f('addressStreet', "Street", 'contact', 'contact', 'addressStreet', 'text', undefined, [], ['Marina', 'Business', 'Bridge', 'Lock']),
  f('addressCity', "City", 'contact', 'contact', 'addressCity', 'text', undefined, [], ['Marina', 'Business', 'Bridge', 'Lock']),
  f('addressState', "State / region", 'contact', 'contact', 'addressState', 'text', undefined, [], ['Marina', 'Business', 'Bridge', 'Lock']),
  f('addressPostcode', "Postcode", 'contact', 'contact', 'addressZip', 'text', undefined, [], ['Marina', 'Business', 'Bridge', 'Lock']),
  f('addressCountry', "Country", 'contact', 'contact', 'addressCountry', 'text', undefined, [], ['Marina', 'Business', 'Bridge', 'Lock']),
  f('fuelDiesel', "Diesel", 'fuel', 'fuel', 'diesel', 'ynn', undefined, ['Marina'], ['Marina']),
  f('fuelGasoline', "Gasoline", 'fuel', 'fuel', 'gas', 'ynn', undefined, ['Marina'], ['Marina']),
  f('fuelEthanolFree', "Ethanol-free gasoline", 'fuel', 'fuel', 'ethanolFree', 'ynn', undefined, ['Marina'], ['Marina']),
  f('fuelPropane', "Propane", 'fuel', 'fuel', 'propane', 'ynn', undefined, ['Marina'], ['Marina']),
  f('fuelElectric', "Electric charging", 'fuel', 'fuel', 'electric', 'ynn', undefined, ['Marina'], ['Marina']),
  f('fuelNotes', "Fuel notes", 'fuel', 'fuel', 'notes', 'notes', undefined, ['Marina'], ['Marina']),
  f('dockTransientSlips', "Transient slips", 'dockage', 'dockage', 'transient', 'count', undefined, ['Marina'], ['Marina']),
  f('dockTotalSlips', "Total slips", 'dockage', 'dockage', 'total', 'count', undefined, ['Marina'], ['Marina', 'Business']),
  f('dockMaxLoa', "Max LOA", 'dockage', 'dockage', 'loaMax', 'length', "length", ['Marina'], ['Marina', 'Business']),
  f('dockMaxBeam', "Max beam", 'dockage', 'dockage', 'beamMax', 'length', "length", ['Marina'], ['Marina', 'Business']),
  f('dockPrice', "Transient price", 'dockage', 'dockage', 'price', 'price', undefined, ['Marina'], ['Marina']),
  f('dockPricing', "Pricing option", 'dockage', 'dockage', 'pricingOption', 'label', undefined, ['Marina'], ['Marina', 'Business']),
  f('dockCurrency', "Currency", 'dockage', 'dockage', 'currency', 'text', undefined, ['Marina'], ['Marina', 'Business']),
  f('dockPriceDate', "Price date", 'dockage', 'dockage', 'priceDate', 'date', undefined, ['Marina'], ['Marina']),
  f('dockFree', "Free dockage", 'dockage', 'dockage', 'isFree', 'flag', undefined, ['Marina'], ['Marina', 'Business']),
  f('dockPower16A', "Shore power 16 A", 'dockage', 'dockage', 'acPower16', 'ynn', undefined, ['Marina'], ['Marina', 'Business']),
  f('dockPower30A', "Shore power 30 A", 'dockage', 'dockage', 'acPower30', 'ynn', undefined, ['Marina'], ['Marina', 'Business']),
  f('dockPower32A', "Shore power 32 A", 'dockage', 'dockage', 'acPower32', 'ynn', undefined, ['Marina'], ['Marina', 'Business']),
  f('dockPower50A', "Shore power 50 A", 'dockage', 'dockage', 'acPower50', 'ynn', undefined, ['Marina'], ['Marina', 'Business']),
  f('dockPower63A', "Shore power 63/64 A", 'dockage', 'dockage', 'acPower64', 'ynn', undefined, ['Marina'], ['Marina', 'Business']),
  f('dockPower100A', "Shore power 100 A", 'dockage', 'dockage', 'acPower100', 'ynn', undefined, ['Marina'], ['Marina', 'Business']),
  f('dockPower200A', "Shore power 200 A", 'dockage', 'dockage', 'acPower200', 'ynn', undefined, [], ['Marina', 'Business']),
  f('dockLiveaboard', "Liveaboards allowed", 'dockage', 'dockage', 'liveaboard', 'ynn', undefined, ['Marina'], ['Marina', 'Business']),
  f('dockFloating', "Floating docks", 'dockage', 'dockage', 'floatingDock', 'ynn', undefined, ['Marina'], ['Marina', 'Business']),
  f('dockFixed', "Fixed docks", 'dockage', 'dockage', 'fixedDock', 'ynn', undefined, [], ['Marina', 'Business']),
  f('dockAlongside', "Alongside / T-head", 'dockage', 'dockage', 'tAlongsideDock', 'ynn', undefined, [], ['Marina', 'Business']),
  f('dockQuay', "Wharf / quay", 'dockage', 'dockage', 'warfQuayDock', 'ynn', undefined, [], ['Marina', 'Business']),
  f('dockConcrete', "Concrete docks", 'dockage', 'dockage', 'concreteDock', 'ynn', undefined, [], ['Marina', 'Business']),
  f('dockWood', "Wood docks", 'dockage', 'dockage', 'woodDock', 'ynn', undefined, [], ['Marina', 'Business']),
  f('dockOther', "Other docks", 'dockage', 'dockage', 'otherDock', 'ynn', undefined, [], ['Marina', 'Business']),
  f('dockSecureAccess', "Secure access", 'dockage', 'dockage', 'secureAccess', 'ynn', undefined, ['Marina'], ['Marina', 'Business']),
  f('dockSecurityPatrol', "Security patrol", 'dockage', 'dockage', 'securityPatrol', 'ynn', undefined, ['Marina'], ['Marina', 'Business']),
  f('dockAccessible', "Disability access", 'dockage', 'dockage', 'disabilityAccess', 'ynn', undefined, ['Marina'], ['Marina', 'Business']),
  f('dockCableTv', "Cable TV", 'dockage', 'dockage', 'cableTv', 'ynn', undefined, [], ['Marina', 'Business']),
  f('dockPhoneHookup', "Phone hookup", 'dockage', 'dockage', 'phoneHookup', 'ynn', undefined, [], ['Marina', 'Business']),
  f('dockNotes', "Dockage notes", 'dockage', 'dockage', 'notes', 'notes', undefined, ['Marina'], ['Marina']),
  f('mooringAvailable', "Moorings available", 'mooring', 'mooring', 'hasMoorings', 'ynn', undefined, ['Marina', 'Anchorage'], ['Marina', 'Anchorage']),
  f('mooringTransient', "Transient moorings", 'mooring', 'mooring', 'transient', 'count', undefined, ['Marina', 'Anchorage'], ['Marina', 'Anchorage']),
  f('mooringTotal', "Total moorings", 'mooring', 'mooring', 'total', 'count', undefined, ['Marina', 'Anchorage'], ['Marina', 'Anchorage']),
  f('mooringPrice', "Mooring price", 'mooring', 'mooring', 'price', 'price', undefined, ['Marina', 'Anchorage'], ['Marina', 'Anchorage']),
  f('mooringPricing', "Pricing option", 'mooring', 'mooring', 'pricingOption', 'label', undefined, ['Marina', 'Anchorage'], ['Marina', 'Anchorage']),
  f('mooringCurrency', "Currency", 'mooring', 'mooring', 'currency', 'text', undefined, ['Marina', 'Anchorage'], ['Marina', 'Anchorage']),
  f('mooringPriceDate', "Price date", 'mooring', 'mooring', 'priceDate', 'date', undefined, [], ['Marina', 'Anchorage']),
  f('mooringFree', "Free moorings", 'mooring', 'mooring', 'isFree', 'flag', undefined, ['Marina', 'Anchorage'], ['Marina', 'Anchorage']),
  f('mooringDinghyDock', "Dinghy dock", 'mooring', 'mooring', 'dinghy', 'ynn', undefined, ['Marina', 'Anchorage'], ['Marina', 'Anchorage']),
  f('mooringLaunch', "Launch service", 'mooring', 'mooring', 'launch', 'ynn', undefined, ['Marina', 'Anchorage'], ['Marina', 'Anchorage']),
  f('mooringLiveaboard', "Liveaboards allowed", 'mooring', 'mooring', 'liveaboard', 'ynn', undefined, ['Marina', 'Anchorage'], ['Marina', 'Anchorage']),
  f('mooringNotes', "Mooring notes", 'mooring', 'mooring', 'notes', 'notes', undefined, ['Marina', 'Anchorage'], ['Marina', 'Anchorage']),
  f('amenWater', "Water", 'amenity', 'amenity', 'water', 'ynn', undefined, ['Marina', 'Anchorage', 'Business'], ['Marina', 'Anchorage', 'Business']),
  f('amenRestrooms', "Restrooms", 'amenity', 'amenity', 'restroom', 'ynn', undefined, ['Marina', 'Anchorage', 'Business'], ['Marina', 'Anchorage', 'Business']),
  f('amenShowers', "Showers", 'amenity', 'amenity', 'shower', 'ynn', undefined, ['Marina', 'Anchorage', 'Business'], ['Marina', 'Anchorage', 'Business']),
  f('amenLaundry', "Laundry", 'amenity', 'amenity', 'laundry', 'ynn', undefined, ['Marina', 'Anchorage', 'Business'], ['Marina', 'Anchorage', 'Business']),
  f('amenTrash', "Trash disposal", 'amenity', 'amenity', 'trash', 'ynn', undefined, ['Marina', 'Anchorage', 'Business'], ['Marina', 'Anchorage', 'Business']),
  f('amenWifi', "Wi-Fi", 'amenity', 'amenity', 'wifi', 'ynn', undefined, ['Marina', 'Anchorage', 'Business'], ['Marina', 'Anchorage', 'Business']),
  f('amenPets', "Pets allowed", 'amenity', 'amenity', 'pets', 'ynn', undefined, ['Marina', 'Anchorage', 'Business'], ['Marina', 'Anchorage', 'Business']),
  f('amenRestaurant', "Restaurant", 'amenity', 'amenity', 'restaurant', 'ynn', undefined, ['Marina', 'Anchorage', 'Business'], ['Marina', 'Anchorage', 'Business']),
  f('amenCourtesyCar', "Courtesy car", 'amenity', 'amenity', 'courtesyCar', 'ynn', undefined, [], ['Marina', 'Anchorage', 'Business']),
  f('amenTransport', "Transportation", 'amenity', 'amenity', 'transportation', 'ynn', undefined, [], ['Marina', 'Anchorage', 'Business']),
  f('amenLodging', "Lodging", 'amenity', 'amenity', 'lodging', 'ynn', undefined, [], ['Marina', 'Anchorage', 'Business']),
  f('amenBar', "Bar", 'amenity', 'amenity', 'bar', 'ynn', undefined, ['Marina', 'Business'], ['Marina', 'Anchorage', 'Business']),
  f('amenBoatRamp', "Boat ramp", 'amenity', 'amenity', 'boatRamp', 'ynn', undefined, [], ['Marina', 'Anchorage', 'Business']),
  f('amenCellReception', "Cell reception", 'amenity', 'amenity', 'cellReception', 'ynn', undefined, [], ['Marina', 'Anchorage', 'Business']),
  f('amenNotes', "Amenity notes", 'amenity', 'amenity', 'notes', 'notes', undefined, ['Marina', 'Anchorage', 'Business'], ['Marina', 'Anchorage', 'Business']),
  f('shopGrocery', "Groceries", 'retail', 'retail', 'grocery', 'ynn', undefined, ['Marina'], ['Marina']),
  f('shopIce', "Ice", 'retail', 'retail', 'ice', 'ynn', undefined, ['Marina'], ['Marina']),
  f('shopChandlery', "Chandlery", 'retail', 'retail', 'marineRetail', 'ynn', undefined, ['Marina'], ['Marina']),
  f('shopHardware', "Hardware", 'retail', 'retail', 'hardware', 'ynn', undefined, [], ['Marina']),
  f('shopFishing', "Fishing supplies", 'retail', 'retail', 'fishingSupplies', 'ynn', undefined, ['Marina'], ['Marina']),
  f('shopNotes', "Retail notes", 'retail', 'retail', 'notes', 'notes', undefined, [], ['Marina']),
  f('svcPumpOut', "Pump-out", 'services', 'services', 'pumpOut', 'ynn', undefined, ['Marina', 'Business'], ['Marina', 'Anchorage', 'Business']),
  f('svcHaulOut', "Haul-out", 'services', 'services', 'haulOut', 'ynn', undefined, ['Marina', 'Business'], ['Marina', 'Anchorage', 'Business']),
  f('svcRepair', "Repairs", 'services', 'services', 'repair', 'ynn', undefined, ['Marina', 'Business'], ['Marina', 'Anchorage', 'Business']),
  f('svcMechanical', "Mechanical", 'services', 'services', 'mechanical', 'ynn', undefined, ['Marina', 'Business'], ['Marina', 'Anchorage', 'Business']),
  f('svcDieselEngines', "Diesel engine repair", 'services', 'services', 'repairDieselEngines', 'ynn', undefined, ['Marina', 'Business'], ['Marina', 'Anchorage', 'Business']),
  f('svcGasEngines', "Gasoline engine repair", 'services', 'services', 'repairGasEngines', 'ynn', undefined, ['Marina', 'Business'], ['Marina', 'Anchorage', 'Business']),
  f('svcElectronics', "Electronics", 'services', 'services', 'electronics', 'ynn', undefined, ['Marina', 'Business'], ['Marina', 'Anchorage', 'Business']),
  f('svcTowing', "Towing", 'services', 'services', 'towing', 'ynn', undefined, ['Business'], ['Marina', 'Anchorage', 'Business']),
  f('svcSalvage', "Rescue and salvage", 'services', 'services', 'rescueAndSalvage', 'ynn', undefined, ['Business'], ['Marina', 'Anchorage', 'Business']),
  f('svcStorage', "Storage", 'services', 'services', 'storage', 'ynn', undefined, ['Business'], ['Marina', 'Anchorage', 'Business']),
  f('svcSailsRigging', "Sails and rigging", 'services', 'services', 'sailsAndRigging', 'ynn', undefined, ['Business'], ['Marina', 'Anchorage', 'Business']),
  f('svcBottomPaint', "Bottom painting", 'services', 'services', 'bottomPainting', 'ynn', undefined, ['Business'], ['Marina', 'Anchorage', 'Business']),
  f('svcFiberglass', "Fiberglass", 'services', 'services', 'fiberglass', 'ynn', undefined, ['Business'], ['Marina', 'Anchorage', 'Business']),
  f('svcWelding', "Welding", 'services', 'services', 'welding', 'ynn', undefined, ['Business'], ['Marina', 'Anchorage', 'Business']),
  f('svcPropeller', "Propeller repair", 'services', 'services', 'propellerRepair', 'ynn', undefined, ['Business'], ['Marina', 'Anchorage', 'Business']),
  f('svcPlumbing', "Plumbing", 'services', 'services', 'plumbing', 'ynn', undefined, ['Business'], ['Marina', 'Anchorage', 'Business']),
  f('svcHvac', "Marine HVAC", 'services', 'services', 'marineHvac', 'ynn', undefined, ['Marina', 'Business'], ['Marina', 'Anchorage', 'Business']),
  f('svcCanvas', "Canvas and upholstery", 'services', 'services', 'canvasAndUpholstery', 'ynn', undefined, ['Business'], ['Marina', 'Anchorage', 'Business']),
  f('svcCarpentry', "Carpentry", 'services', 'services', 'carpentry', 'ynn', undefined, ['Business'], ['Marina', 'Anchorage', 'Business']),
  f('svcPaint', "Paint", 'services', 'services', 'paint', 'ynn', undefined, ['Business'], ['Marina', 'Anchorage', 'Business']),
  f('svcWashWax', "Wash and wax", 'services', 'services', 'washAndWax', 'ynn', undefined, ['Business'], ['Marina', 'Anchorage', 'Business']),
  f('svcSurveyors', "Surveyors", 'services', 'services', 'surveyors', 'ynn', undefined, ['Business'], ['Marina', 'Anchorage', 'Business']),
  f('svcBrokers', "Boat brokers", 'services', 'services', 'boatBrokers', 'ynn', undefined, ['Business'], ['Marina', 'Anchorage', 'Business']),
  f('svcCharter', "Charter", 'services', 'services', 'charter', 'ynn', undefined, ['Business'], ['Marina', 'Anchorage', 'Business']),
  f('svcWaterTaxi', "Water taxi", 'services', 'services', 'waterTaxi', 'ynn', undefined, ['Business'], ['Marina', 'Anchorage', 'Business']),
  f('svcNotes', "Service notes", 'services', 'services', 'notes', 'notes', undefined, ['Marina', 'Business'], ['Marina', 'Anchorage', 'Business']),
  f('bizSeasonal', "Seasonal", 'business', 'business', 'seasonal', 'ynn', undefined, ['Business'], ['Marina', 'Business']),
  f('bizCards', "Cards accepted", 'business', 'business', 'credit', 'ynn', undefined, ['Business'], ['Marina', 'Business']),
  f('bizCash', "Cash accepted", 'business', 'business', 'cash', 'ynn', undefined, ['Business'], ['Marina', 'Business']),
  f('bizCheques', "Cheques accepted", 'business', 'business', 'check', 'ynn', undefined, [], ['Marina', 'Business']),
  f('bizPublic', "Open to the public", 'business', 'business', 'public', 'ynn', undefined, ['Business'], ['Marina', 'Business']),
  f('bizNotes', "Business notes", 'business', 'business', 'notes', 'notes', undefined, ['Business'], ['Marina', 'Business']),
]

export const FIELD_BY_KEY: ReadonlyMap<string, FieldDef> = new Map(
  FIELDS.map((d) => [d.key, d])
)
