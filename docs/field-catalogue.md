# Field catalogue

Every ActiveCaptain detail field, how it maps into a structured waypoint, and
which templates switch it on by default. This is the authoritative field list
referenced by `REQUIREMENTS.md` §4.2; the plugin's field table is built from it.

- **Key**: the property in `feature.properties` (or a root member).
- **Kind**: `Yes/No/Nearby` is a string enum and `Unknown` is absent. `length`
  and `depth` are numbers in metres with `x-sk-category`.
- **Status**: `root` maps to a root waypoint member; `default`/`optional` are
  curatable fields (`default` when some template switches it on, else
  `optional`); `excluded` is never served.
- **Default on for**: the POI types whose template has the field switched on
  out of the box. Wherever else the field occurs it is optional (off, but the
  user can switch it on).
- **Found in**: POI types whose sampled records carried the field (2026-12-02
  sample, plus a Lock record checked 2026-12-03).

133 fields. POI types: Marina, Anchorage, Business, Bridge, Hazard, Inlet, BoatRamp, Ferry, Dam, Lock.


## Identity

| Key | Title | AC source | Kind | Unit category | Status | Default on for | Found in | Note |
|---|---|---|---|---|---|---|---|---|
| `name` | Name | `pointOfInterest.name` | text |  | root | — | Anchorage, BoatRamp, Bridge, Business, Dam, Ferry, Hazard, Inlet, Marina | Root `name` of the waypoint |
| `description` | Description | `pointOfInterest.notes` | notes |  | root | — | Anchorage, BoatRamp, Bridge, Dam, Ferry, Hazard, Inlet, Marina | ActiveCaptain "PoiNotes" become the root `description` (template sets includeDescription) |
| `type` | POI type | `pointOfInterest.poiType` | text |  | root | — | Anchorage, BoatRamp, Bridge, Business, Dam, Ferry, Hazard, Inlet, Marina | Selects the template: Marina → actcapt:marina |
| `geometry` | Position | `pointOfInterest.mapLocation` | text |  | root | — | Anchorage, BoatRamp, Bridge, Business, Dam, Ferry, Hazard, Inlet, Marina | feature.geometry Point |
| `lastModified` | Last updated on ActiveCaptain | `pointOfInterest.dateLastModified` | date-time |  | default | Marina, Anchorage, Business, Bridge, Hazard, Inlet, BoatRamp, Ferry, Dam, Lock | Anchorage, BoatRamp, Bridge, Business, Dam, Ferry, Hazard, Inlet, Marina, Lock | Newest of all section dates, so one field answers "how fresh is this?" |
| `acUrl` | ActiveCaptain page | `pointOfInterest.id` | URL |  | default | Marina, Anchorage, Business, Bridge, Hazard, Inlet, BoatRamp, Ferry, Dam, Lock | Marina, Anchorage, Business, Bridge, Hazard, Inlet, BoatRamp, Ferry, Dam, Lock | Derived link to the POI page, for reviews and photos |

## Reviews

| Key | Title | AC source | Kind | Unit category | Status | Default on for | Found in | Note |
|---|---|---|---|---|---|---|---|---|
| `rating` | Rating (0–5) | `reviewSummary.averageRating` | rating |  | default | Marina, Anchorage, Business | Anchorage, BoatRamp, Bridge, Business, Ferry, Hazard, Inlet, Marina |  |
| `reviewCount` | Number of reviews | `reviewSummary.numberOfReviews` | integer |  | default | Marina, Anchorage, Business | Anchorage, BoatRamp, Bridge, Business, Ferry, Hazard, Inlet, Marina |  |

## Navigation

| Key | Title | AC source | Kind | Unit category | Status | Default on for | Found in | Note |
|---|---|---|---|---|---|---|---|---|
| `navApproachDepth` | Approach depth | `navigation.depthApproach` | length | depth | default | Marina, Bridge | Bridge, Marina |  |
| `navTideRange` | Tide range | `navigation.tide` | length | depth | default | Marina, Anchorage, Bridge | Anchorage, Bridge, Marina |  |
| `navCurrent` | Current | `navigation.current` | enum |  | default | Marina, Anchorage, Business, Bridge | Anchorage, Bridge, Business, Marina | e.g. Moderate |
| `navBridgeClearance` | Bridge clearance | `navigation.bridgeHeight` | length | length | default | Marina, Anchorage, Bridge | Anchorage, Bridge, Marina | 0 means "not given": stored absent |
| `navFixedBridge` | Fixed bridge | `navigation.fixedBridge` | Yes/No/Nearby |  | default | Marina, Anchorage, Business, Bridge | Anchorage, Bridge, Business, Marina |  |
| `navNotes` | Navigation notes | `navigation.notes` | notes |  | default | Marina, Anchorage, Business, Bridge | Anchorage, Bridge, Business, Marina |  |
| `` |  | `navigation.distanceUnit` | unit |  | excluded | — | Anchorage, Bridge, Business, Marina | Consumed by unit conversion |

## Contact

| Key | Title | AC source | Kind | Unit category | Status | Default on for | Found in | Note |
|---|---|---|---|---|---|---|---|---|
| `vhfChannel` | VHF channel | `contact.vhfChannel` | text |  | default | Marina, Business, Bridge, Lock | Bridge, Business, Marina, Lock | Free text: "09,16,69" |
| `phone` | Phone | `contact.phone` | text |  | default | Marina, Business, Bridge, Lock | Bridge, Business, Marina, Lock |  |
| `phoneAfterHours` | After-hours contact | `contact.afterHourContact` | text |  | default | Marina, Business, Bridge, Lock | Bridge, Business, Marina, Lock |  |
| `email` | Email | `contact.email` | text |  | default | Marina, Business | Bridge, Business, Marina, Lock |  |
| `website` | Website | `contact.website` | URL |  | default | Marina, Business | Bridge, Business, Marina, Lock |  |
| `addressStreet` | Street | `contact.addressStreet` | text |  | optional | — | Bridge, Business, Marina, Lock |  |
| `addressCity` | City | `contact.addressCity` | text |  | optional | — | Bridge, Business, Marina, Lock |  |
| `addressState` | State / region | `contact.addressState` | text |  | optional | — | Bridge, Business, Marina, Lock |  |
| `addressPostcode` | Postcode | `contact.addressZip` | text |  | optional | — | Bridge, Business, Marina, Lock |  |
| `addressCountry` | Country | `contact.addressCountry` | text |  | optional | — | Bridge, Business, Marina, Lock | Mixed "US" / "United States" |

## Fuel

| Key | Title | AC source | Kind | Unit category | Status | Default on for | Found in | Note |
|---|---|---|---|---|---|---|---|---|
| `fuelDiesel` | Diesel | `fuel.diesel` | Yes/No/Nearby |  | default | Marina | Marina |  |
| `fuelGasoline` | Gasoline | `fuel.gas` | Yes/No/Nearby |  | default | Marina | Marina |  |
| `fuelEthanolFree` | Ethanol-free gasoline | `fuel.ethanolFree` | Yes/No/Nearby |  | default | Marina | Marina |  |
| `fuelPropane` | Propane | `fuel.propane` | Yes/No/Nearby |  | default | Marina | Marina |  |
| `fuelElectric` | Electric charging | `fuel.electric` | Yes/No/Nearby |  | default | Marina | Marina |  |
| `fuelNotes` | Fuel notes | `fuel.notes` | notes |  | default | Marina | Marina | Fuel prices, when given, live here as text |
| `` |  | `fuel.currency` | unit |  | excluded | — | Marina | Consumed with a price; no fuel price field was seen |
| `` |  | `fuel.volumeUnits` | unit |  | excluded | — | Marina | No volume fields were seen |
| `` |  | `fuel.distanceUnit` | unit |  | excluded | — | Marina | Consumed by unit conversion |

## Dockage

| Key | Title | AC source | Kind | Unit category | Status | Default on for | Found in | Note |
|---|---|---|---|---|---|---|---|---|
| `dockTransientSlips` | Transient slips | `dockage.transient` | integer |  | default | Marina | Marina |  |
| `dockTotalSlips` | Total slips | `dockage.total` | integer |  | default | Marina | Business, Marina |  |
| `dockMaxLoa` | Max LOA | `dockage.loaMax` | length | length | default | Marina | Business, Marina |  |
| `dockMaxBeam` | Max beam | `dockage.beamMax` | length | length | default | Marina | Business, Marina |  |
| `dockPrice` | Transient price | `dockage.price` | price |  | default | Marina | Marina | Number; meaning set by pricing option |
| `dockPricing` | Pricing option | `dockage.pricingOption` | enum |  | default | Marina | Business, Marina | e.g. PerFoot |
| `dockCurrency` | Currency | `dockage.currency` | text |  | default | Marina | Business, Marina | ISO code; "UNK" stored absent |
| `dockPriceDate` | Price date | `dockage.priceDate` | date-time |  | default | Marina | Marina | Prices go stale; boaters need the date |
| `dockFree` | Free dockage | `dockage.isFree` | boolean |  | default | Marina | Business, Marina |  |
| `dockPower16A` | Shore power 16 A | `dockage.acPower16` | Yes/No/Nearby |  | default | Marina | Business, Marina | Europe |
| `dockPower30A` | Shore power 30 A | `dockage.acPower30` | Yes/No/Nearby |  | default | Marina | Business, Marina |  |
| `dockPower32A` | Shore power 32 A | `dockage.acPower32` | Yes/No/Nearby |  | default | Marina | Business, Marina | Europe |
| `dockPower50A` | Shore power 50 A | `dockage.acPower50` | Yes/No/Nearby |  | default | Marina | Business, Marina |  |
| `dockPower63A` | Shore power 63/64 A | `dockage.acPower64` | Yes/No/Nearby |  | default | Marina | Business, Marina | Europe |
| `dockPower100A` | Shore power 100 A | `dockage.acPower100` | Yes/No/Nearby |  | default | Marina | Business, Marina |  |
| `dockPower200A` | Shore power 200 A | `dockage.acPower200` | Yes/No/Nearby |  | optional | — | Business, Marina |  |
| `dockLiveaboard` | Liveaboards allowed | `dockage.liveaboard` | Yes/No/Nearby |  | default | Marina | Business, Marina |  |
| `dockFloating` | Floating docks | `dockage.floatingDock` | Yes/No/Nearby |  | default | Marina | Business, Marina |  |
| `dockFixed` | Fixed docks | `dockage.fixedDock` | Yes/No/Nearby |  | optional | — | Business, Marina |  |
| `dockAlongside` | Alongside / T-head | `dockage.tAlongsideDock` | Yes/No/Nearby |  | optional | — | Business, Marina |  |
| `dockQuay` | Wharf / quay | `dockage.warfQuayDock` | Yes/No/Nearby |  | optional | — | Business, Marina |  |
| `dockConcrete` | Concrete docks | `dockage.concreteDock` | Yes/No/Nearby |  | optional | — | Business, Marina |  |
| `dockWood` | Wood docks | `dockage.woodDock` | Yes/No/Nearby |  | optional | — | Business, Marina |  |
| `dockOther` | Other docks | `dockage.otherDock` | Yes/No/Nearby |  | optional | — | Business, Marina |  |
| `dockSecureAccess` | Secure access | `dockage.secureAccess` | Yes/No/Nearby |  | default | Marina | Business, Marina |  |
| `dockSecurityPatrol` | Security patrol | `dockage.securityPatrol` | Yes/No/Nearby |  | default | Marina | Business, Marina |  |
| `dockAccessible` | Disability access | `dockage.disabilityAccess` | Yes/No/Nearby |  | default | Marina | Business, Marina |  |
| `dockCableTv` | Cable TV | `dockage.cableTv` | Yes/No/Nearby |  | optional | — | Business, Marina |  |
| `dockPhoneHookup` | Phone hookup | `dockage.phoneHookup` | Yes/No/Nearby |  | optional | — | Business, Marina |  |
| `dockNotes` | Dockage notes | `dockage.notes` | notes |  | default | Marina | Marina |  |
| `` |  | `dockage.distanceUnit` | unit |  | excluded | — | Business, Marina | Consumed by unit conversion |

## Moorings

| Key | Title | AC source | Kind | Unit category | Status | Default on for | Found in | Note |
|---|---|---|---|---|---|---|---|---|
| `mooringAvailable` | Moorings available | `mooring.hasMoorings` | Yes/No/Nearby |  | default | Marina, Anchorage | Anchorage, Marina |  |
| `mooringTransient` | Transient moorings | `mooring.transient` | integer |  | default | Marina, Anchorage | Anchorage, Marina |  |
| `mooringTotal` | Total moorings | `mooring.total` | integer |  | default | Marina, Anchorage | Anchorage, Marina |  |
| `mooringPrice` | Mooring price | `mooring.price` | price |  | default | Marina, Anchorage | Anchorage, Marina |  |
| `mooringPricing` | Pricing option | `mooring.pricingOption` | enum |  | default | Marina, Anchorage | Anchorage, Marina |  |
| `mooringCurrency` | Currency | `mooring.currency` | text |  | default | Marina, Anchorage | Anchorage, Marina |  |
| `mooringPriceDate` | Price date | `mooring.priceDate` | date-time |  | optional | — | Anchorage, Marina |  |
| `mooringFree` | Free moorings | `mooring.isFree` | boolean |  | default | Marina, Anchorage | Anchorage, Marina |  |
| `mooringDinghyDock` | Dinghy dock | `mooring.dinghy` | Yes/No/Nearby |  | default | Marina, Anchorage | Anchorage, Marina |  |
| `mooringLaunch` | Launch service | `mooring.launch` | Yes/No/Nearby |  | default | Marina, Anchorage | Anchorage, Marina |  |
| `mooringLiveaboard` | Liveaboards allowed | `mooring.liveaboard` | Yes/No/Nearby |  | default | Marina, Anchorage | Anchorage, Marina |  |
| `mooringNotes` | Mooring notes | `mooring.notes` | notes |  | default | Marina, Anchorage | Anchorage, Marina |  |
| `` |  | `mooring.distanceUnit` | unit |  | excluded | — | Anchorage, Marina | Consumed by unit conversion |

## Amenities

| Key | Title | AC source | Kind | Unit category | Status | Default on for | Found in | Note |
|---|---|---|---|---|---|---|---|---|
| `amenWater` | Water | `amenity.water` | Yes/No/Nearby |  | default | Marina, Anchorage, Business | Anchorage, Business, Marina |  |
| `amenRestrooms` | Restrooms | `amenity.restroom` | Yes/No/Nearby |  | default | Marina, Anchorage, Business | Anchorage, Business, Marina |  |
| `amenShowers` | Showers | `amenity.shower` | Yes/No/Nearby |  | default | Marina, Anchorage, Business | Anchorage, Business, Marina |  |
| `amenLaundry` | Laundry | `amenity.laundry` | Yes/No/Nearby |  | default | Marina, Anchorage, Business | Anchorage, Business, Marina |  |
| `amenTrash` | Trash disposal | `amenity.trash` | Yes/No/Nearby |  | default | Marina, Anchorage, Business | Anchorage, Business, Marina |  |
| `amenWifi` | Wi-Fi | `amenity.wifi` | Yes/No/Nearby |  | default | Marina, Anchorage, Business | Anchorage, Business, Marina |  |
| `amenPets` | Pets allowed | `amenity.pets` | Yes/No/Nearby |  | default | Marina, Anchorage, Business | Anchorage, Business, Marina |  |
| `amenRestaurant` | Restaurant | `amenity.restaurant` | Yes/No/Nearby |  | default | Marina, Anchorage, Business | Anchorage, Business, Marina |  |
| `amenCourtesyCar` | Courtesy car | `amenity.courtesyCar` | Yes/No/Nearby |  | optional | — | Anchorage, Business, Marina |  |
| `amenTransport` | Transportation | `amenity.transportation` | Yes/No/Nearby |  | optional | — | Anchorage, Business, Marina |  |
| `amenLodging` | Lodging | `amenity.lodging` | Yes/No/Nearby |  | optional | — | Anchorage, Business, Marina |  |
| `amenBar` | Bar | `amenity.bar` | Yes/No/Nearby |  | default | Marina, Business | Anchorage, Business, Marina |  |
| `amenBoatRamp` | Boat ramp | `amenity.boatRamp` | Yes/No/Nearby |  | optional | — | Anchorage, Business, Marina |  |
| `amenCellReception` | Cell reception | `amenity.cellReception` | Yes/No/Nearby |  | optional | — | Anchorage, Business, Marina |  |
| `amenNotes` | Amenity notes | `amenity.notes` | notes |  | default | Marina, Anchorage, Business | Anchorage, Business, Marina |  |

## Retail

| Key | Title | AC source | Kind | Unit category | Status | Default on for | Found in | Note |
|---|---|---|---|---|---|---|---|---|
| `shopGrocery` | Groceries | `retail.grocery` | Yes/No/Nearby |  | default | Marina | Marina |  |
| `shopIce` | Ice | `retail.ice` | Yes/No/Nearby |  | default | Marina | Marina |  |
| `shopChandlery` | Chandlery | `retail.marineRetail` | Yes/No/Nearby |  | default | Marina | Marina |  |
| `shopHardware` | Hardware | `retail.hardware` | Yes/No/Nearby |  | optional | — | Marina |  |
| `shopFishing` | Fishing supplies | `retail.fishingSupplies` | Yes/No/Nearby |  | default | Marina | Marina |  |
| `shopNotes` | Retail notes | `retail.notes` | notes |  | optional | — | Marina |  |

## Services

| Key | Title | AC source | Kind | Unit category | Status | Default on for | Found in | Note |
|---|---|---|---|---|---|---|---|---|
| `svcPumpOut` | Pump-out | `services.pumpOut` | Yes/No/Nearby |  | default | Marina, Business | Anchorage, Business, Marina |  |
| `svcHaulOut` | Haul-out | `services.haulOut` | Yes/No/Nearby |  | default | Marina, Business | Anchorage, Business, Marina |  |
| `svcRepair` | Repairs | `services.repair` | Yes/No/Nearby |  | default | Marina, Business | Anchorage, Business, Marina |  |
| `svcMechanical` | Mechanical | `services.mechanical` | Yes/No/Nearby |  | default | Marina, Business | Anchorage, Business, Marina |  |
| `svcDieselEngines` | Diesel engine repair | `services.repairDieselEngines` | Yes/No/Nearby |  | default | Marina, Business | Anchorage, Business, Marina |  |
| `svcGasEngines` | Gasoline engine repair | `services.repairGasEngines` | Yes/No/Nearby |  | default | Marina, Business | Anchorage, Business, Marina |  |
| `svcElectronics` | Electronics | `services.electronics` | Yes/No/Nearby |  | default | Marina, Business | Anchorage, Business, Marina |  |
| `svcTowing` | Towing | `services.towing` | Yes/No/Nearby |  | default | Business | Anchorage, Business, Marina |  |
| `svcSalvage` | Rescue and salvage | `services.rescueAndSalvage` | Yes/No/Nearby |  | default | Business | Anchorage, Business, Marina |  |
| `svcStorage` | Storage | `services.storage` | Yes/No/Nearby |  | default | Business | Anchorage, Business, Marina |  |
| `svcSailsRigging` | Sails and rigging | `services.sailsAndRigging` | Yes/No/Nearby |  | default | Business | Anchorage, Business, Marina |  |
| `svcBottomPaint` | Bottom painting | `services.bottomPainting` | Yes/No/Nearby |  | default | Business | Anchorage, Business, Marina |  |
| `svcFiberglass` | Fiberglass | `services.fiberglass` | Yes/No/Nearby |  | default | Business | Anchorage, Business, Marina |  |
| `svcWelding` | Welding | `services.welding` | Yes/No/Nearby |  | default | Business | Anchorage, Business, Marina |  |
| `svcPropeller` | Propeller repair | `services.propellerRepair` | Yes/No/Nearby |  | default | Business | Anchorage, Business, Marina |  |
| `svcPlumbing` | Plumbing | `services.plumbing` | Yes/No/Nearby |  | default | Business | Anchorage, Business, Marina |  |
| `svcHvac` | Marine HVAC | `services.marineHvac` | Yes/No/Nearby |  | default | Marina, Business | Anchorage, Business, Marina |  |
| `svcCanvas` | Canvas and upholstery | `services.canvasAndUpholstery` | Yes/No/Nearby |  | default | Business | Anchorage, Business, Marina |  |
| `svcCarpentry` | Carpentry | `services.carpentry` | Yes/No/Nearby |  | default | Business | Anchorage, Business, Marina |  |
| `svcPaint` | Paint | `services.paint` | Yes/No/Nearby |  | default | Business | Anchorage, Business, Marina |  |
| `svcWashWax` | Wash and wax | `services.washAndWax` | Yes/No/Nearby |  | default | Business | Anchorage, Business, Marina |  |
| `svcSurveyors` | Surveyors | `services.surveyors` | Yes/No/Nearby |  | default | Business | Anchorage, Business, Marina |  |
| `svcBrokers` | Boat brokers | `services.boatBrokers` | Yes/No/Nearby |  | default | Business | Anchorage, Business, Marina |  |
| `svcCharter` | Charter | `services.charter` | Yes/No/Nearby |  | default | Business | Anchorage, Business, Marina |  |
| `svcWaterTaxi` | Water taxi | `services.waterTaxi` | Yes/No/Nearby |  | default | Business | Anchorage, Business, Marina |  |
| `svcNotes` | Service notes | `services.notes` | notes |  | default | Marina, Business | Anchorage, Business, Marina |  |

## Business

| Key | Title | AC source | Kind | Unit category | Status | Default on for | Found in | Note |
|---|---|---|---|---|---|---|---|---|
| `bizSeasonal` | Seasonal | `business.seasonal` | Yes/No/Nearby |  | default | Business | Business, Marina |  |
| `bizCards` | Cards accepted | `business.credit` | Yes/No/Nearby |  | default | Business | Business, Marina |  |
| `bizCash` | Cash accepted | `business.cash` | Yes/No/Nearby |  | default | Business | Business, Marina |  |
| `bizCheques` | Cheques accepted | `business.check` | Yes/No/Nearby |  | optional | — | Business, Marina |  |
| `bizPublic` | Open to the public | `business.public` | Yes/No/Nearby |  | default | Business | Business, Marina |  |
| `bizNotes` | Business notes | `business.notes` | notes |  | default | Business | Business, Marina |  |

## Featured review

| Key | Title | AC source | Kind | Unit category | Status | Default on for | Found in | Note |
|---|---|---|---|---|---|---|---|---|
| `` | Featured review (title, text, author, photos, votes, dates) | `featuredReview.*` | text |  | excluded | — | Anchorage, BoatRamp, Bridge, Business, Ferry, Hazard, Inlet, Marina | A community member's own writing and handle: link to it via acUrl instead of copying it |

## Business program

| Key | Title | AC source | Kind | Unit category | Status | Default on for | Found in | Note |
|---|---|---|---|---|---|---|---|---|
| `` | Garmin business program (ad tier, call-to-action flags) | `businessProgram.*` | text |  | excluded | — | Marina | Advertising metadata, not boating data |
