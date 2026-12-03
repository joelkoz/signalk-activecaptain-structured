// Synthetic ActiveCaptain records: the API's shape, invented values.
'use strict'

function marina(over = {}) {
  return {
    pointOfInterest: {
      id: 900001,
      name: 'Example Harbour Marina',
      poiType: 'Marina',
      mapLocation: { latitude: 38.5, longitude: -76.5 },
      dateLastModified: '2025-04-01T10:00:00.123',
      notes: [{ field: 'PoiNotes', value: 'Sheltered basin.\r\nCall ahead.' }]
    },
    reviewSummary: { averageRating: 4.26, numberOfReviews: 12 },
    navigation: {
      id: 900001,
      dateLastModified: '2025-06-01T08:00:00',
      depthApproach: 3.048,
      tide: 0,
      current: 'Moderate',
      bridgeHeight: 0,
      fixedBridge: 'Unknown',
      distanceUnit: 'Meter',
      notes: [{ field: 'Navigation', value: 'Follow the marked channel.' }]
    },
    contact: {
      id: 900001,
      dateLastModified: '2024-01-01T00:00:00',
      vhfChannel: '09,16',
      phone: '+1 555 0100',
      afterHourContact: '',
      email: '',
      website: 'www.example.org',
      addressStreet: '1 Dock Street',
      addressCity: 'Harbourtown',
      addressState: '',
      addressZip: '',
      addressCountry: 'US'
    },
    fuel: {
      id: 900001,
      dateLastModified: '2025-01-01T00:00:00',
      diesel: 'Yes',
      gas: 'No',
      ethanolFree: 'Unknown',
      propane: 'Nearby',
      electric: 'Unknown',
      currency: 'USD',
      volumeUnits: 'Gallon',
      distanceUnit: 'Meter',
      notes: [{ field: 'Fuel', value: 'Fuel dock at the end of B pier.' }]
    },
    dockage: {
      id: 900001,
      dateLastModified: '2025-02-01T00:00:00',
      transient: 20,
      total: 0,
      loaMax: 30.48,
      beamMax: 0,
      price: 3.5,
      pricingOption: 'PerFoot',
      currency: 'USD',
      priceDate: '2025-02-01T00:00:00',
      isFree: false,
      acPower30: 'Yes',
      acPower50: 'Yes',
      liveaboard: 'No',
      floatingDock: 'Yes',
      distanceUnit: 'Meter',
      notes: [{ field: 'ShorePower', value: '30 A and 50 A on all piers.' }]
    },
    mooring: {
      id: 900001,
      dateLastModified: '2024-05-01T00:00:00',
      hasMoorings: 'No',
      transient: 0,
      price: 0,
      currency: 'UNK',
      isFree: false,
      pricingOption: 'Unknown',
      distanceUnit: 'Meter'
    },
    featuredReview: { createdBy: 'Someone', text: 'Lovely place.', rating: 5 },
    businessProgram: { programTier: 1 },
    ...over
  }
}

function bridge(over = {}) {
  return {
    pointOfInterest: {
      id: 900002,
      name: 'Example Lift Bridge',
      poiType: 'Bridge',
      mapLocation: { latitude: 38.6, longitude: -76.4 },
      dateLastModified: '2024-03-03T03:03:03'
    },
    navigation: {
      id: 900002,
      dateLastModified: '2024-03-03T03:03:03',
      bridgeHeight: 4.2672,
      fixedBridge: 'No',
      distanceUnit: 'Meter'
    },
    contact: { id: 900002, vhfChannel: '13', phone: '' },
    ...over
  }
}

function lock(over = {}) {
  return {
    pointOfInterest: {
      id: 900003,
      name: 'Example Lock 1',
      poiType: 'Lock',
      mapLocation: { latitude: 42.5, longitude: -73.5 },
      dateLastModified: '2020-07-29T11:24:54.339'
    },
    contact: { id: 900003, vhfChannel: '13', phone: '+1 555 0199' },
    ...over
  }
}

/** A minimal record for any type at a position. */
function simple(id, poiType, lat, lon, name = `${poiType} ${id}`) {
  return {
    pointOfInterest: {
      id,
      name,
      poiType,
      mapLocation: { latitude: lat, longitude: lon },
      dateLastModified: '2025-01-01T00:00:00'
    },
    reviewSummary: { averageRating: 3, numberOfReviews: 1 }
  }
}

module.exports = { marina, bridge, lock, simple }
