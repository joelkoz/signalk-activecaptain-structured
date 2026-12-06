# Requirements: signalk-activecaptain-structured

This document is for AI agents implementing or reviewing this plugin. It is
the authoritative implementation spec and test plan. The field-by-field
mapping is in [`docs/field-catalogue.md`](docs/field-catalogue.md).

## 1. Purpose and scope

A Signal K server plugin that publishes Garmin ActiveCaptain points of interest
as **structured waypoints** (SignalK/signalk-server#3407 core contract,
SignalK/signalk-server#3077 waypoint profile). It replaces `signalk-activecaptain-resources`, which serves
the same points as read-only notes with a pre-rendered HTML description.

The plugin is:

1. a read-only **`templates` provider**: one template per ActiveCaptain POI
   type (`actcapt:marina`, `actcapt:anchorage`, …);
2. a read-only **`waypoints` provider**, answering positioned queries from a
   **local store**, so points stay available offshore;
3. a **fetch engine** that fills and refreshes the store from ActiveCaptain at
   a polite rate;
4. a **plotter-extension panel** (Freeboard-SK, "FSK", is the reference host) for
   server-wide serve switches and status;
5. a standalone **web app** for the pre-fetch grid and per-template field
   curation.

There is no server plugin-config UI: settings live in the panel and web app.

### 1.1 Out of scope for v1

- Writing to ActiveCaptain (reviews, edits). The `acUrl` field links there.
- Notes output for clients that predate structured waypoints (decided: warn
  instead, §11).
- Search on template fields (SignalK/freeboard-sk#1429; later a query proxy,
  §6.6).
- A route-corridor pre-fetch helper, or drawn areas (decided: grid only).
- ActiveCaptain photos and review text (`featuredReview` is never served).

## 2. Package and runtime

| Item | Value |
|---|---|
| npm name / plugin id | `signalk-activecaptain-structured` |
| `signalk.displayName` | "ActiveCaptain - Structured Waypoints" |
| keywords | `signalk-node-server-plugin`, `signalk-webapp`, `signalk-category-plotter-extensions`, `signalk-category-chart-plotters` |
| `signalk-plugin-enabled-by-default` | `true`: it works with no configuration (viewed areas fill automatically) |
| Node | `>=24` (Signal K community baseline; `node:sqlite` with no native dependency, so nothing to compile at install). Venus OS v3.80+ ships its own armv7 Node 24; R*Tree there is untested (fallback in §5.1) |
| Server | 2.31+ for non-admin writes (`router.access('readwrite')`); older servers work with admin-only settings writes |
| Licence | MIT. The ActiveCaptain HTTP client is new code; if any of the old plugin's code is reused, its MIT notice is kept in `NOTICE`. |
| Language | TypeScript plugin (CommonJS output); React + Vite for the web app and the panel (two entry points, one build into `public/`) |

`public/` is served by the server's webapp mount at
`/signalk-activecaptain-structured/`; the panel is
`/signalk-activecaptain-structured/panel.html` from the same build. The
`signalk-webapp` keyword is justified because the package has a real
standalone web app (the provider guide's warning is about packages whose only
UI is iframe assets).

## 3. Data source: the ActiveCaptain community API

Unauthenticated JSON endpoints, as used by the old plugin. Facts verified
2026-12-02:

- **List** `POST https://activecaptain.garmin.com/community/api/v1/points-of-interest/bbox`
  `{north, west, south, east, zoomLevel, poiTypes?}` → `pointsOfInterest[]`:
  `id`, `mapLocation{latitude,longitude}`, `name`, `poiType`,
  `reviewSummary{averageRating, numberOfReviews}`, `poiCount`. A cell is
  listed at `zoomLevel: 17`. A few entries are still clusters there
  (`poiCount > 1`, about 4% in a dense area, sometimes mixing types). Zoom 18
  and above split them but cap a list at 200 entries, so each cluster is
  re-listed in a small box around it (±0.004° at zoom 18, halving per level,
  up to zoom 20). Only points inside the cell are kept.
- **Detail** `GET …/points-of-interest/<id>/summary` → the full record
  (sections `pointOfInterest`, `navigation`, `contact`, `fuel`, `dockage`,
  `mooring`, `amenity`, `retail`, `services`, `business`, `reviewSummary`,
  `featuredReview`, `businessProgram`), 1–12 KB.
- Values are `Yes`/`No`/`Nearby`/`Unknown` strings; lengths are metres (with a
  `distanceUnit` marker the client checks); prices carry `currency`,
  `pricingOption` and `priceDate`; section notes are `[{field, value}]`.
- **POI types:** Marina, Anchorage, Business, Bridge, Hazard, Inlet,
  BoatRamp, Ferry, Dam, Lock (Lock confirmed 2026-12-03 on the Erie Canal; its
  records carry contact details like a bridge).

**Client rules:** an honest `User-Agent` naming the plugin and version; one
request in flight by default; token-bucket rate limit (§5.4); exponential
backoff on 429/5xx; never retries a 404 (deleted POI → delete locally).

**Risk (accepted, inherited from the old plugin):** this is an undocumented
community API without a key. Garmin can change or block it. Mitigations: the
store keeps serving what it has; the client is isolated behind one module
(`src/ac/client.ts`) with recorded-shape contract tests, so a change is a
one-module fix; the polite rate is the default and has a hard cap.

## 4. The templates

### 4.1 One template per POI type

| Key (`templates` resource id) | `id` (waypoint `type`) | `name` | `icon` / `icons` |
|---|---|---|---|
| `waypoints:actcapt:marina` | `actcapt:marina` | Marina (ActiveCaptain) | `marina` / `["marina"]` |
| `waypoints:actcapt:anchorage` | `actcapt:anchorage` | Anchorage (ActiveCaptain) | `anchorage` / fixed |
| … one per type: business, bridge, hazard, inlet, boatramp, ferry, dam, lock | | | the FSK built-in POI id of the same name |

- `resourceType: "waypoints"`, `includeDescription: true` (ActiveCaptain's
  main "PoiNotes" are the root `description`), `summary` per template
  (proposal: Marina `rating, fuelDiesel, dockMaxLoa, navApproachDepth,
  vhfChannel`; Anchorage `rating, navApproachDepth, navTideRange`; Bridge
  `navBridgeClearance, navFixedBridge, vhfChannel`).
- Icons are **bare ids** (shared vocabulary), fixed to one entry: FSK's
  built-in POI icon ids already equal the lowercased ActiveCaptain type, and a
  Symbols API override (`fsk:marina`) then applies automatically.
- Every schema field carries `readOnly: true` (provider-managed). The schema
  never sets `additionalProperties: false` and declares no reserved name.
- Published only for **served** types (§7.1): a switched-off type has no
  waypoints, so its template is withdrawn too.
- Carries `$source: "signalk-activecaptain-structured"` (as in the RFC's
  example).
- Carries **`"userCreatable": false`**: these templates describe provider-managed
  data, so a client should not offer them when the user creates a waypoint.
  This member is proposed for SignalK/signalk-server#3407 (§16); clients that
  don't know it ignore it, as the RFC requires for unknown template members.

### 4.2 Fields

The authoritative list is [`docs/field-catalogue.md`](docs/field-catalogue.md):
per field its key, kind, unit category, which POI types carry it, and its
**per-template default**.
Rules:

- Keys are flat, section-prefixed camelCase (`fuelDiesel`, `dockMaxLoa`,
  `svcHaulOut`); never colons, never `^sk[A-Z]`.
- `Yes`/`No`/`Nearby` → `{"type":"string","enum":["Yes","No","Nearby"]}`.
  **`Unknown` is stored as an absent field**, so a show rule never reads
  unknown as no.
- Lengths → `number` in metres with `x-sk-category` `depth` (approach depth,
  tide range) or `length` (bridge clearance, max LOA, max beam). The section's
  `distanceUnit` is checked (`Meter`; `Foot` is converted; anything else makes
  the value absent). A value of 0 is "not given" and is absent.
- Counts (slips, moorings) and prices: 0 is "not given" and is absent.
- A rating is absent when there are no reviews.
- `isFree` flags: ActiveCaptain defaults them to `false`, so only `true` is
  served.
- Websites: `http(s)://` links are kept, a bare host gets `https://`, and any
  other scheme (`javascript:`, `mailto:`) is dropped. The value is
  community-edited.
- Prices → `number` plus the currency (`dockCurrency`, ISO code; `UNK` →
  absent), pricing option and price date fields.
- Text fields: a bare CR or CRLF is stored as `\n` (a bare CR is a line
  break in Markdown and would split a view's table row).
- Section notes → one text field per section (`fuelNotes`, …), entries joined
  with blank lines, `field: value` prefixes dropped where the field is the
  generic `PoiNotes`.
- `lastModified` = newest `dateLastModified` across all sections (RFC 3339);
  `acUrl` = `https://activecaptain.garmin.com/en-US/pois/<id>`.
- Never served: `featuredReview.*` (a member's writing and handle) and
  `businessProgram.*` (Garmin advertising metadata).

### 4.3 Curation is per template and is a projection

The store keeps the **complete raw record** (§5.1). Settings hold, per
template, the set of switched-on field keys (initially the shipped defaults).
Both the template schema and each served waypoint's bag are built from that
set at serve time. Changing it never refetches anything. A changed template is
picked up by FSK on its next template load; saved FSK show rules on a field
that is switched off stop matching, so the web app warns before switching a
field off.

### 4.4 Views

Every template carries `views` (SignalK/signalk-server#3407 §1.7): Mustache
text a client renders as GitHub-Flavored Markdown. They are generated in
`src/ac/views.ts` from the fields the template declares, so a view never
names a field curation switched off, and they follow curation like the
schema does.

- **`detail`** (every type), in order, each block shown only when it has
  something to show:
  1. a rating line: `★ 4.3 · 12 reviews`;
  2. one two-column table: a row per value (depths, lengths, counts, VHF,
     phone, current), links for email (`mailto:`) and website, the address
     joined with commas, a price row (`3.5 USD per foot as of <date>`:
     price, currency, pricing with `PerFoot` → "per foot", `PerMeter` →
     "per metre", `FlatRate` → "flat rate", any other code in brackets; shown
     when the price, currency or pricing has a value, the date only with
     them), and **mark rows** that gather `Yes`/`No`/
     `Nearby` and flag fields: `✓ Diesel ✗ Gasoline ✓ Propane (nearby)`.
     Mark rows: Fuel, Shore power, Docks, Dockage, Moorings, Amenities,
     Retail, Services, Business. The table and each row appear only when
     one of their fields has a value;
  3. section notes as paragraphs (`**Fuel:** …`), inserted unescaped
     (`{{{…}}}`) so their paragraphs and numbered lists survive, like the
     root description. Accepted risk: a note that holds a code fence or an
     HTML block would swallow what follows it. Checked 2026-12-04 against
     3,044 stored notes: none has a fence, setext underline, HTML block or
     heading;
  4. a footer: `[ActiveCaptain page](…) · updated <date>`.

  The view does not use `@description`, so the client shows the root
  description as it normally does. Every curatable field has exactly one
  place in the layout, and every field a template declares is named in its
  detail view (tests check both).
- **`summary`** for the types with a `summary` field list (Marina,
  Anchorage, Business, Bridge, Lock): the same fields with short labels,
  joined by ` · `, e.g. `★ 4.3 · Diesel · LOA 30 m · Approach 3 m · VHF 16`
  or `Clearance 4.3 m · Opening · VHF 13`. Hazard, Inlet, Boat ramp, Ferry
  and Dam have no summary list and so no summary view; clients fall back as
  the RFC says.
- **Line breaks.** Mustache drops the whitespace, newline included, of a
  line that holds only section tags. The generator therefore starts every
  piece of content with its newline (`"\n\n"` before a block, `"\n"`
  before a table row), so the line a newline ends always holds text. A
  block's leading `"\n\n"` sits inside the section of whichever of its
  parts shows first, next to that part's text. A test checks that no line
  but the first is section tags and whitespace only. Rows built from several parts (marks,
  address, price) leave out GFM's optional closing pipe.
- **"Has any value" guards** (the table header, a multi-field row, a
  separator between joined parts) use §1.7's "any of several" section,
  `{{#a,b,c}}…{{/a,b,c}}`: bare references only, in section tags only.
  Comparisons (`|eq:`) cannot join a list and nest as sections instead. No
  view nests sections more than 4 deep with every field on; renderers may
  cap nesting (the reference renderer at 64), and a test holds every view to
  8 or less.
- Size: with the default fields the views add about 34 KB to the templates
  list (4 KB gzipped); with every field, 63 KB (6 KB gzipped).

## 5. The engine

### 5.1 Store

SQLite file in `app.getDataDirPath()`, opened with `node:sqlite`. Node's bundled
SQLite includes R*Tree (verified 2026-12-03 on Node 24: macOS and linux arm64).
The backend is detected at runtime, because Venus OS's own Node 24 is untested.
On open, the store runs `CREATE VIRTUAL TABLE IF NOT EXISTS poi_rtree USING
rtree(…)` inside a try/catch.
- On success, the `rtree` backend is used.
- On `no such module: rtree`, the store uses the `index` backend instead: a
  plain index on `poi(lat, lon)` with a bounding-box query, which is fast
  enough at ActiveCaptain's scale.
- The backend in use is recorded in `meta`, logged once via `app.debug`, and
  reported by `GET /status`.
- There is one query layer with two strategies, so position, bbox and `limit`
  return identical results on either backend. Only the candidate selection
  differs; distance filtering and ordering are shared.

| Table | Contents |
|---|---|
| `poi` | `rid` integer PK (the R*Tree id), `ac_id` unique, `poi_type`, `name`, `lat`, `lon`, `cell`, `list_sig` (name + rating + review count as last listed), `state` (`indexed` = seen in a list, no detail yet; `complete`), `raw` (gzipped detail JSON, null until complete), `ac_modified`, `fetched_at`, `last_served_at` (updated at most hourly), `stale` (list signature changed: refresh) |
| `poi_id` (without rowid) | `uuid` PK (the waypoint id, §6.1), `ac_id` unique, `poi_type`. Written when a point is first listed or fetched. Kept when a complete point is evicted or cleared, so references to it still resolve. Deleted when ActiveCaptain no longer has the point (gone from a list that returned it before, or its detail record is missing or unusable), and when Clear viewed removes a point that was never complete (it was never served, so nothing references it) |
| `poi_rtree` | R*Tree over complete points (lon/lat), for position and bbox queries (`rtree` backend only) |
| `cell` | `cell_id` (`"<lat>_<lon>"`, 1° grid, south-west corner, one canonical form), `listed_at`, `last_error`. Counts are computed from `poi`; the selection lives in settings |
| `meta` | schema version, store backend |

A point keeps the cell it was listed in, even when its detail position lies
in the next cell, so the next list of that cell finds it.

Only `complete` rows are ever served (decision: complete or absent).

The point data is a cache, so a schema change may upgrade it by wiping it
(§14); `poi_id` is not, and a schema change must carry it over. On open, a store file whose `meta`
schema differs from the code's, that has no `meta`, or whose header or schema
cannot be read (not a database, a malformed file, a `meta` of another shape)
is deleted, logged via `app.debug` with the reason, and created again empty. Any other open error
(busy, locked, read-only, I/O) is thrown and never causes a deletion. The
pre-fetch selection lives in settings, so selected cells are listed and
fetched again by themselves; viewed areas refill when viewed.

### 5.2 Work queue

One queue, one worker, ordered by priority then distance:

| Priority | Work | Source |
|---|---|---|
| P0 | detail for one id | `getResource` for a known id (`poi_id`) of a served type whose point is not complete: still `indexed`, or evicted or cleared (a note, route or destination waypoint) |
| P1 | list a cell, then details nearest-first | a viewed area (FSK area query) |
| P2 | list a cell, then details | selected pre-fetch cells, cell by cell |
| P3 | refresh | change-detected and over-age points (§5.6) |

- A **list** call covers one 1° cell (the same grid as pre-fetch), so viewed
  areas and pre-fetch share one index and one freshness record per cell. A
  viewed cell's list is reused for 24 h before a P1 query lists it again; a
  selected cell is relisted weekly (P2), which is when change detection runs.
- A viewed area plans at most the 9 cells nearest its centre.
- A point fetched by id before it was ever listed (P0) gets its list
  signature on its first listing without being flagged as changed.
- Ids found in a list become `indexed` rows and queue for detail. Types that
  are switched off are not queued (they are still indexed: listing is one call
  per cell regardless).
- A P1 burst ends when the viewed area changes: FSK's next area query
  re-prioritises around the new centre; unfinished P1 work drops to P2 if its
  cell is selected, otherwise it is discarded.

### 5.3 Telling FSK about finished waypoints

When a detail completes (or a refresh changes a served point), the plugin
emits the projected waypoint as a v2 delta, the same shape the server's
resources API emits:
`app.handleMessage(pluginId, {updates:[{values:[{path:'resources.waypoints.<uuid>', value}]}]}, SKVersion.v2)`.
Deltas are coalesced (up to 1 s or 50 values per message). A deleted POI emits
`value: null`. Freeboard-SK (since SignalK/freeboard-sk#1442) merges these one
id at a time, so points pop in without a refetch (verified end to end).

A delta goes out only for a point inside an area a client asked about in the
last 2 hours (the area log below): nobody else can be showing it. This also
matters because the server's plugin wrapper around `handleMessage` drops the
third (`skVersion`) argument on current servers, so plugin deltas take the v1
path and their values are stored in the v1 full data model, which is never
pruned. Limiting deltas to viewed areas keeps that small; a one-line server
fix (forward `skVersion` in the wrapper) removes it.

**Serve switches apply live.** The plugin keeps a log of the areas it answered
in the last 2 hours. Switching a type off emits `value: null` for that type's
points inside those areas; switching it on emits their values. That bounds the
push to what an open Freeboard can be holding (coalesced as above).
**Curation applies on reload:** FSK reads templates when it loads, so the web
app says "Reload Freeboard to see the new fields" and no deltas are sent.

### 5.4 Rate and online state

- Token bucket, default **2 requests/s** (0.5 s apart). The web app offers
  1 s, 0.5 s and 0.25 s between requests; the API accepts 0.2 to 4/s (hard
  cap). 429 or 5xx → back off (2 s doubling to 5 min),
  resume at the configured rate after a success.
- **Offline detection:** a network failure marks the engine offline. Once a
  minute it retries the most urgent queued item; its success means online
  again. Offline, everything is served from the store, and P0 callers are
  answered at once (not found) instead of waiting.
- **Stop:** plugin stop aborts the rate-limit or offline wait and any request
  in flight, so a stop never waits out a backoff.

### 5.5 List safety

A list that is not a list (404, no `pointsOfInterest`, non-JSON) is an error,
never "no points". A list that comes back empty while the cell has complete
points, or that is missing over half of them (more than 10), deletes nothing;
the cell records the error. Points inside a cluster that could not be split
(§3) are not deleted either.

### 5.6 Refresh (decided: change detection + max age)

- Every cell list compares each id's `list_sig` with the stored one; a change
  (name, rating or review count) queues the point at P3.
- Ids the list no longer returns for that cell are deleted (null delta). A
  point that cell's list never returned (fetched on demand, filed under its
  detail position) is left alone; its own cell's list or its max-age refresh
  decides.
- Any complete point older than **max age** (default 90 days, settable) queues
  at P3 the next time its cell is listed.
- Web app: per-cell **Refresh now** relists the cell and requeues all its
  points at P2.
- A refreshing point keeps serving its old copy until the new one is complete.

### 5.7 Disk cap

Default cap 500 MB. Over the cap, evict complete points that are **not** in a
selected cell, least recently served first. Web app shows store size and
offers **Clear viewed-only data**. Neither removes a point's waypoint id
(`poi_id`), so a saved note, route or destination still resolves: it is
fetched again on demand (P0). (A dense 1° cell is roughly 600–1,000
points at about 1–2 KB gzipped each, so a cap of 500 MB is generous.)

## 6. The waypoints provider

### 6.1 Waypoint shape

```jsonc
"14ec2161-63d6-4e32-8633-bc95054c80fc": {   // waypointId(11858), see below
  "name": "Example Harbour Marina",
  "description": "ActiveCaptain PoiNotes text",
  "type": "actcapt:marina",
  "feature": {
    "type": "Feature",
    "geometry": { "type": "Point", "coordinates": [-76.48, 38.97] },
    "properties": {
      "skIcon": "marina",
      "readOnly": true,
      "rating": 4.5, "reviewCount": 190,
      "fuelDiesel": "Yes", "dockMaxLoa": 45.72, "navApproachDepth": 3.66,
      "vhfChannel": "09,16", "acUrl": "https://activecaptain.garmin.com/en-US/pois/11858",
      "lastModified": "2026-09-02T16:12:02Z"
      // … the template's switched-on fields; absent when Unknown
    }
  },
  "timestamp": "2026-12-03T10:15:00Z"   // when the plugin fetched it
}
```

Ids are **UUIDs derived from the ActiveCaptain id**: the first 16 bytes of
`sha256("signalk-activecaptain-structured:poi:" + id)`, with the version
nibble set to 4 and the variant bits to `10`. They must be v4-shaped because
Signal K's `href` schemas (notes `?href=`, a note's `href`, the Course API
destination, route points) accept only UUID v4 ids; an `ac-<id>` id made every
note lookup and course destination on these points fail with 400. A real v5
UUID would not match. The derivation is fixed (a test pins one value): the same
point gets the same id on every server, after every restart and reinstall.
Never change the namespace string.

A hash only works one way, so the store keeps each id in `poi_id` to map it
back to the ActiveCaptain id. A reference resolves on a server that has listed
or fetched the point, even after the point was evicted or cleared. On a
server that never has (a fresh install, or a route copied from another
server) it resolves once the area is viewed or pre-fetched. The ActiveCaptain
id itself is in `acUrl` when that field is switched on.

### 6.2 `listResources(query)`

Answers **only from the store, only complete points of served types**, never
waiting on the network.

| Query | Answer |
|---|---|
| `position` + `distance` | points within `distance` metres of `position` (same semantics as the built-in provider's `passFilter`), R*Tree prefilter; also enqueues P1 work for the cells it touches |
| `bbox` | points inside it (antimeridian-crossing boxes split in two); enqueues P1 |
| either, plus `limit` | nearest-first to `position` (or the bbox centre), cut at `limit` |
| any geo query | at most 2,000 points, nearest the centre first (projection runs on the event loop) |
| no `position` and no `bbox` (with or without `limit`) | rejects, by design. Freeboard probes with `limit=N+1` and treats a rejection as a large source, so it then queries by area, which is what tells the engine where to fetch. Answering the probe from a store that is still small would make Freeboard load the source once and never query by area. The server drops a rejecting provider from merged lists. The server prints the rejection of a single-provider list with `console.error`, so it is worded for the boater reading the log and has a one-line `stack` with no frames, which Node prints in brackets: `[signalk-activecaptain-structured: declined a waypoint list with no map area. This is normal (map apps such as Freeboard-SK ask this when they load or refresh waypoints); nothing is wrong.]`. Freeboard re-probes on every waypoint refresh after a rejection, so the line recurs. The client gets only the server's generic 404 "Error retrieving resources!". |
| `position` without `distance`, or an invalid `position` or `bbox` | rejects with a plain error ("positioned query required …", "invalid position", "invalid bbox"), stack included |
| any other param (`zoom`, `href`, future `q`) | ignored |

### 6.3 `getResource(id)`

- Not a UUID → reject at once ("not an ActiveCaptain waypoint id").
- A UUID not in `poi_id` (another provider's waypoint, or a point this
  store never listed), or a known point of a type switched off → not found,
  without logging and without an ActiveCaptain request.
- Complete → the projected waypoint, and the point counts as served (eviction
  order, §5.7).
- Not complete (still `indexed`, or evicted or cleared) and online → P0 fetch, awaited up to 10 s, then served;
  otherwise not found. Offline → not found.

### 6.4 Writes

`setResource` and `deleteResource` reject (read-only provider; every waypoint
also carries `readOnly: true`).

### 6.5 The templates provider

`listResources({resourceType})` returns the served types' templates keyed
`waypoints:actcapt:<type>` when `resourceType` is absent or `waypoints`, else
`{}`. `getResource` by key. Writes reject. Templates are regenerated whenever
curation or serve switches change.

### 6.6 Room for the query proxy

A proposed Freeboard-SK helper route would push a property query to providers
in-process through `app.resourcesApi.listResources`. v1
keeps that door open without building it: the store's projection and filter
and filter work is confined to `Service.listWaypoints` (candidates from the
store, then projection), and unknown params are ignored rather than rejected.
Adding a `q` param later (evaluating `resources.setFilter` conditions on the
projected bag) is a change to §6.2 and that one method.

## 7. Settings and private API

### 7.1 Settings (server-wide)

`settings.json` in the data dir:

```jsonc
{
  "servedTypes": ["Marina","Anchorage","Business","Bridge","Hazard","Inlet","BoatRamp","Ferry","Dam","Lock"],
  "fields": { "Marina": ["rating","fuelDiesel", "…"], "Anchorage": ["…"] },  // absent type = shipped defaults
  "cells": ["38_-77", "38_-76"],          // selected pre-fetch cells
  "ratePerSecond": 2,
  "maxAgeDays": 90,
  "diskCapMB": 500
}
```

`PUT /settings` merges onto the current settings: keys a request leaves out
keep their value (`fields` is replaced as a whole when sent).

Server-wide by design: a type switched off is neither fetched nor served, for
every device.

### 7.2 Routes (`/plugins/signalk-activecaptain-structured/api/…`)

| Method + path | Access | Use |
|---|---|---|
| `GET /status` | `readonly` | online, queue depth by priority, rate, store size, store backend (`rtree`/`index`), counts by type, and the cell being listed with the points found in it so far (`listing`) |
| `GET /settings` · `PUT /settings` | `readonly` · `readwrite` | the §7.1 document (validated; unknown keys rejected) |
| `GET /cells?bbox=…` | `readonly` | cells in view with state, counts, age, progress, and `listing` (points found so far) for the cell being listed |
| `POST /cells/:id/refresh` | `readwrite` | §5.6 Refresh now |
| `GET /fields` | `readonly` | the field catalogue (keys, titles, kinds, per-type presence and defaults) |
| `DELETE /store/viewed` | `readwrite` | Clear viewed-only data |

Declared with `router.access(level)`, so read-only users can see status and
readwrite users can change settings without admin. On servers without
`access()` (< 2.31) the routes fall back to the default (admin) gate.

## 8. Plotter-extension panel

Manifest: `requires: ["buttons","panels.iframe"]`, `optional: ["windows","display","nightMode","panels.state"]`.
Two iframe panels: `actcapt-panel` (`panel.html`) and `actcapt-webapp`
(`index.html`, the web app, opened only in a window).
One `mapToolbar` button (Material icon `sailing`) toggles the panel
(`lifecycle: keepAlive`). The panel polls `GET /status` every 3 s while on
screen (`panel.state` when available).

Contents:

1. **Old-plugin banner** when `signalk-activecaptain-resources` is enabled.
2. **Status line**: Online · 1/s · queue 312, or Offline, serving the store.
3. **Serve switches**: one row per POI type with its icon, count stored, and a
   switch (server-wide; readwrite users only, others see it disabled).
4. **Configuration…** (pre-fetch areas and fields): opens the
   `actcapt-webapp` panel in a host window (`windows`) when available, else
   the web app in a new tab.

Settings writes from the panel and the web app re-read the settings first
(read-modify-write), so neither overwrites a change the other made.

The panel follows the host's theme (`display`) and night mode.

## 9. Web app

Two tabs, React + Leaflet (OpenSeaMap base layer, as charts-provider-simple's
NOAA tab):

- **Pre-fetch**: a 1° grid over the map. Click or drag to select or deselect
  cells. A selected cell is a **block**, numbered in selection order (`01`,
  `02`, …, kept in that order in `settings.cells`; removing one renumbers the
  rest). The map shows each block's number large and red at its centre, and
  fills the block green from the bottom in proportion to detail progress
  (complete / indexed), blue above. Counts and age are in the tooltip. A side
  list shows "Block NN" with a progress bar, counts, age and Refresh now.
  Listing a dense block takes many requests (one per cluster), so while a
  block is being listed its outline pulses and its line reads "Listing… N
  points found so far" (`listing` in `GET /cells` and `GET /status`). A footer shows the
  queue, rate and store size, with the rate, max age and disk cap settings.
- **Fields to include**: a template picker (one per POI type), then the
  template's fields grouped by section, **each field with its own checkbox**
  (the unit of curation). Sections collapse and expand; each has a switch that
  is only an all-on / all-off shortcut and shows a half state when some of its
  fields are on. Edits are a **draft per section**: nothing is written until
  that section's **Save**; **Cancel** returns it to the saved choice and
  **Reset to defaults** sets the draft to the shipped defaults (still needing
  Save). An unsaved section is outlined and marked "unsaved", and a draft that
  switches fields off notes that saved show rules on them will stop matching
  (no per-checkbox confirmation). Saving a template back to exactly its
  defaults removes its override. Changing template with unsaved sections asks
  first; drafts survive switching to the Pre-fetch tab. A live preview of the
  template's summary follows the draft.
- The old-plugin banner appears here too.

Responsive: usable at phone width and inside an FSK window.

## 10. Units

The plugin stores lengths in metres and tags them with `x-sk-category`, so
every client that honours Unit Preferences displays them in the user's units.
The panel and web app display only counts, ages, rates and sizes, no
quantities with Signal K units.

## 11. Migration from signalk-activecaptain-resources

No user data to convert: the old plugin stored nothing. The panel and the web
app check whether the old plugin is running by asking the public resources API
which `notes` providers are registered
(`GET /signalk/v2/api/resources/notes/_providers`, with the user's session). If
`signalk-activecaptain-resources` is listed, they show a banner saying every
point will appear twice and how to remove it. (The plugin cannot check this
itself: the server's plugin map is internal, and the shared plugin CI rejects
using it.) The README states the minimum Freeboard-SK version (the first
release with SignalK/freeboard-sk#1442) and explains that notes-only clients
will not show these points.

## 12. Engineering rules

- Complete or absent: never serve an `indexed` point.
- The ActiveCaptain client is the only module that talks to the network.
- The provider methods never wait on the network, except `getResource`'s
  bounded P0 wait.
- Nothing in the request path throws past the provider boundary; failures are
  logged with `app.debug` (expected conditions) or `app.error` (unexpected).
- Never serve `featuredReview` or `businessProgram`.
- Rate cap is hard: no code path exceeds 4 requests/s.
- Public repo carries no boat-specific details; test fixtures are synthetic
  records in ActiveCaptain's shape, not copied community content.

## 13. Test plan

**Unit (node --test, no network):**
- Mapping: each POI type's synthetic record → raw store → projection; Unknown
  absent; zero lengths absent; `UNK` currency absent; notes joining;
  `lastModified` = newest section date.
- Templates: each conforms to SignalK/signalk-server#3407 (required members, no reserved names, no
  `additionalProperties: false`, `x-sk-category` only on numbers); curation
  changes schema and bag together.
- Views: the detail layout places every curatable field once; for every
  type and both the default and the full field set, views name only
  declared fields, use only plain Mustache tags and pass the reference
  validator (`signalk-template-views`) with no errors or warnings; rendered
  through that package, the Marina fixture gives a rating line, one
  well-formed table (Yes/No/Nearby marks, joined address, spelled-out
  pricing, no empty rows), notes and a footer, with no stray blank lines; a point with nothing for
  the table renders no table; pricing without a price shows, a price date
  alone does not; a missing first part keeps its block's blank line; summary
  views join only the parts shown; a CR inside a text value stays on its
  row. Every declared field is named in the detail view; every tag uses a
  known specifier; a section takes only a bare field or a comparison, never
  a format, and no tag prints a boolean or a comparison (§1.7 prints those as
  `Yes`/`No`); comma lists appear only in section tags and hold only bare
  references; no view nests sections more than 8 deep; no source line but
  the first is section tags and whitespace only.
- Query: position/distance, bbox (incl. antimeridian), `limit` ordering, probe
  answer, rejection without geo (one friendly log line, no stack frames; malformed
  geo keeps its plain error), served-type filter, never `indexed`.
  The same query cases run against **both store backends**: `rtree`, and
  `index` forced through an injectable option. Results must be identical. A
  separate test checks that the open-time probe picks `index` when rtree
  creation throws `no such module: rtree`.
- Store open: a store of another schema, with no `meta`, or whose header or
  schema cannot be read is deleted and starts empty (both backends, no WAL
  or SHM left, settings kept); a current store is kept; a store that is
  locked or cannot be opened throws and is kept with its data.
- Queue: priority order, nearest-first, P1 re-prioritisation, switched-off
  types not queued.
- Rate limiter and backoff (fake timers); offline detection and resume.
- Change detection: changed signature → P3; vanished id → delete + null delta;
  max age.
- Delta coalescing.
- Settings validation; route access levels registered.

**Contract:** the ActiveCaptain client against recorded response *shapes*
(synthetic values), plus an opt-in live smoke test (`npm run test:live`, one
list and one detail call) that CI does not run.

**Integration (a dedicated Signal K dev server with current Freeboard-SK):**
1. Fresh install, enabled by default; FSK probe classes the provider large.
2. Pan to a new area: points pop in via deltas while the queue runs.
3. Select cells in the web app; progress fills; restart the server; queue
   resumes.
4. Block network (offline): stored points still serve; status says offline.
5. Switch Marina off in the panel: no new marina fetches; marinas already on
   screen disappear without a reload (null deltas). Switch back on: they
   return.
6. Curate Marina fields: template and waypoints change; FSK details form shows
   the new set; the switch-off warning appears.
7. A route linking an ActiveCaptain waypoint that was evicted, or lies in a
   listed cell not yet fetched: `getResource` P0 fetch, route
   draws.
8. Old plugin enabled alongside: banners show.
9. Read-only user: status visible, switches disabled, writes 403.

**Platform (CI):** the shared Signal K `plugin-ci` workflow runs the suite on
Node 24 on Linux x64, Linux arm64, macOS and Windows (the store tests create
the R*Tree table on each), and scans for internal or deprecated server APIs.

## 14. Repository and publishing

- Standalone `AGENTS.md`, `REQUIREMENTS.md`, `CLAUDE.md` (`@AGENTS.md`), user
  README with screenshots, `CHANGELOG.md`, MIT `LICENSE`, `signalk.appIcon`
  as a committed source PNG ≥128×128 whitelisted in `files`.
- CI: the SK reusable `plugin-ci` workflow; build scripts log to stderr,
  because the registry's pack check parses stdout. Aim for a Signal K plugin
  registry score of 100.
- Publishing: no publish workflow and no npm token in CI. The maintainer
  publishes to npm by hand (with 2FA) from a clean checkout of a `main` commit
  that has a passing CI run of its own (the registry's plugin-CI check looks
  for one on the exact published commit).
- Upgrades: published since 0.9.0. From then on a change to the store schema,
  settings or waypoint ids needs an upgrade path from every published
  version. The point data (`poi`, `poi_rtree`, `cell`) is a cache, so a
  deliberate wipe (a `SCHEMA_VERSION` bump, §5.1) is an acceptable upgrade
  for it, noted in the changelog with advice to upgrade while online.
  `poi_id` is not a cache: it maps waypoint UUIDs back to ActiveCaptain ids
  for saved routes, notes and destinations, so a schema change carries its
  rows into the new store (today a bump deletes the whole file). Settings are
  never dropped or reset: `loadSettings` rejects the whole file on any
  validation failure, so a change that narrows validation first makes
  loading tolerant, and new keys are optional. Waypoint ids never change
  (§6.1).
- Changelog: the App Store shows GitHub Releases when the repo has any, else
  `CHANGELOG.md`; a GitHub Release, if cut, carries the `CHANGELOG.md` entry.

## 15. Design decisions (2026-12-03)

- **Fill:** viewed areas *and* selected pre-fetch cells (§5.2).
- **v1 extras:** fetch-rate control (§5.4) and the disk cap with "Clear
  viewed-only data" (§5.7). No panel "Fetch this view now"; panel search
  deferred to SignalK/freeboard-sk#1429 / the query proxy.
- **Live updates:** serve switches live, curation on reload (§5.3).
- **Template picker:** emit `userCreatable: false` (§4.1) and propose it.
- **Defaults:** the field catalogue's per-template defaults. The maintainer
  reviewed them in the built web app against real stored data on 2026-12-05,
  before the first npm release, and adjusted Marina, Anchorage and Business;
  the other templates kept the catalogue's choice.

- **Node floor:** `>=24`, the Signal K community baseline (§2). The store's
  rtree fallback (§5.1) covers platforms whose Node build lacks R*Tree.

## 16. Related upstream work

- `userCreatable` as an optional template member on
  SignalK/signalk-server#3407.
- Freeboard-SK: hide templates with `userCreatable: false` from the waypoint
  template picker.
- Signal K server: forward the third (`skVersion`) argument in the plugin
  `handleMessage` wrapper, so plugin v2 deltas stay out of the v1 data model
  (§5.3).
- Freeboard-SK: show `format: "date-time"` fields as local dates in waypoint
  details (they show as raw ISO strings today).
