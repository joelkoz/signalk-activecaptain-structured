# Agent Instructions

Before changing or debugging this repository, read in this order:

1. `README.md` — end-user documentation (once it exists). Keep it user-facing;
   developer material belongs here and in `REQUIREMENTS.md`.
2. `REQUIREMENTS.md` — the authoritative implementation spec and test plan:
   data source, templates, store, fetch engine, provider query semantics,
   settings and routes, panel, web app, migration.
3. `docs/field-catalogue.md` — every ActiveCaptain field, its waypoint key,
   kind, unit category and per-template default.
4. The contracts this plugin implements, at their public homes:
   - Structured Resources RFC (templates, `type`, typed properties):
     SignalK/signalk-server#3407; waypoint profile: SignalK/signalk-server#3077.
   - Resource Provider plugins and the v2 resources API: the Signal K server
     developer docs.
   - Plotter Extensions API (the panel): the proposed REST-API docs under
     `SignalK/signalk-server` (`docs/develop/rest-api/proposed/`) and the
     `signalk-plotterext-bus` npm package.

## What this plugin is

A Signal K server plugin that publishes Garmin ActiveCaptain points of interest
as **structured waypoints**. It replaces `signalk-activecaptain-resources`,
which served them as read-only notes. It is five parts in one package:

- a read-only **`templates` provider**, with one template per POI type
  (`actcapt:marina`, …);
- a read-only **`waypoints` provider** answering positioned queries from a
  local SQLite store;
- a **fetch engine** that fills and refreshes the store at a polite rate;
- a **plotter-extension panel** for serve switches and status (Freeboard-SK
  is the reference host);
- a **web app** for the 1° pre-fetch grid and per-template field curation.

There is no plugin-config schema UI. Settings live in the panel and web app
and are stored in the plugin data directory.

## Repository layout

```
src/
  index.ts        Plugin entry: lifecycle, provider registration, routes.
                  The only module that touches the Signal K `app` object.
  service.ts      Glue: settings, store, engine, projection, live switch
                  deltas, query parsing. Providers and routes use it.
  settings.ts     settings.json validation, load and save.
  ac/
    client.ts     The ONLY network module (list cell with cluster split,
                  detail by id, rate limiting, errors).
    fields.ts     The curatable field table (must match
                  docs/field-catalogue.md; a test checks it).
    mapping.ts    Raw record → normalised values → waypoint / template.
    types.ts      ActiveCaptain shapes, POI types.
  store/
    store.ts      node:sqlite store; rtree/index backends; one query layer.
    geo.ts        Distances, the 1° cell grid, antimeridian handling.
  engine/
    engine.ts     Worker loop, viewed/selected planning, refresh, P0, offline.
    queue.ts      Priority work queue (P0–P3, nearest the view first).
    rate.ts       Token pacing, hard cap, backoff.
    deltas.ts     Coalesced v2 resource deltas.
  providers/      waypoints, templates and plotterExtensions providers.
  api/routes.ts   /plugins/signalk-activecaptain-structured/api/* routes.
web/              React + Vite: index.html (web app: PrefetchTab, FieldsTab)
                  and panel.html (plotter-extension panel) → public/.
test/             node --test suites against plugin/ (synthetic fixtures).
assets/icon.png   App Store icon.
plugin/, public/  Build output (gitignored, rebuilt by `prepare`).
```

## Build / test / run

```sh
npm install
npm run build      # tsc → plugin/, vite → public/
npm test           # builds the server, type-checks web/, runs node --test
npm run test:live  # opt-in: real ActiveCaptain calls
npm run dev        # vite dev server for web/ (proxies to a server on :3000)
```

Requires Node 24 or later (`node:sqlite`). Test against a dedicated Signal K
dev server instance running a current Freeboard-SK, never a shared or
production server.

`npm test` never touches the network. `npm run test:live` is an opt-in smoke
test against the real ActiveCaptain API (one cell list, one detail); CI never
runs it. Run it sparingly.

## Engineering rules

- **Complete or absent.** A point is served only after its full detail record
  is stored. Never serve an `indexed` row.
- **Waypoint ids are fixed UUIDs.** `waypointId()` hashes the ActiveCaptain
  id into a UUID v4-shaped id (Signal K `href`s accept nothing else). Never
  change its namespace or derivation: saved notes, routes and destinations
  would lose their waypoints. A test pins one value.
- **One network module.** Only `src/ac/client.ts` talks to ActiveCaptain. It
  sends an honest `User-Agent`, obeys the token bucket, and backs off on 429
  and 5xx.
- **Hard rate cap.** No code path exceeds 4 requests/s, whatever the settings
  say.
- **Provider methods never wait on the network.** The one exception is
  `getResource`'s bounded (10 s) P0 fetch. Nothing in the request path throws
  past the provider boundary.
- **Store the raw record; curate at serve time.** Field curation is a
  projection over the complete raw record. Changing it never refetches.
- **Both store backends stay equivalent.** Every query case is tested against
  `rtree` and the `(lat, lon)` index fallback, with identical results.
- **Template rules** (RFC #3407): every field `readOnly: true`; never
  `additionalProperties: false`; no reserved names (`^sk[A-Z]`, `readOnly`,
  `coordinatesMeta`) as field keys; `x-sk-category` only on numbers that are
  physical quantities, with values in the category's base unit (metres).
- **Never serve** `featuredReview` (a member's own writing and handle) or
  `businessProgram` (Garmin advertising metadata).
- **Unknown is absent.** `Unknown` values, zero lengths and the `UNK` currency
  are left out, never stored as "No" or 0.
- **Logging:** `app.debug` for expected conditions, `app.error` for
  unexpected ones.
- **Public repo hygiene.** No vessel- or owner-specific details. Test fixtures
  are synthetic records in ActiveCaptain's shape, not copied community
  content.
- **Docs stay standalone.** Cite specs by their public home (issue or repo),
  never by a path on a developer's machine.
- **No version bumps in contributor PRs.** Releases are cut from `v*` tags.
