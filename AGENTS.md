# Agent Instructions

Before changing or debugging this repository, read in this order:

1. `README.md` — end-user documentation. Keep it user-facing;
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
    views.ts      Template views (detail, summary): Mustache → Markdown,
                  generated from the declared fields.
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
- **Published since 0.9.0: every change upgrades what users already have.**
  A change to the store schema, `settings.json` or waypoint ids needs an
  upgrade path from every published version.
  - **Store:** the point data (`poi`, `poi_rtree`, `cell`) is a cache, so a
    deliberate wipe is an acceptable upgrade for it. Bump `SCHEMA_VERSION`
    in `store.ts` whenever the tables change; a store of another schema is
    deleted on open and refills. Say so in the changelog, and tell users to
    upgrade while online: viewed and pre-fetched points are all fetched again.
  - **`poi_id` is not cache.** It is the only way back from a waypoint UUID
    to its ActiveCaptain id (`waypointId()` is one-way), and saved routes,
    notes and destinations resolve through it. Today a `SCHEMA_VERSION` bump
    deletes the whole file, `poi_id` included, so the next change that bumps
    it must first carry the `poi_id` rows into the new store.
  - **Settings** are user choices: never drop or reset them. `loadSettings`
    rejects the whole file when any part fails `validateSettings` (an unknown
    key, a field key or POI type that no longer exists, a number outside
    `LIMITS`) and falls back to the defaults, which the next save writes over
    the user's file. A change that narrows validation must first make loading
    tolerant (drop unknown field keys and types, clamp numbers), and a new
    key must be optional. `fields[t]` lists the switched-on fields, so a field
    added later stays off for types the user already customised: decide that
    on purpose.
  - **Ids never change** (`waypointId()` is frozen, above).
- **One network module.** Only `src/ac/client.ts` talks to ActiveCaptain. It
  sends an honest `User-Agent`, obeys the token bucket, and backs off on 429
  and 5xx.
- **Hard rate cap.** No code path exceeds 4 requests/s, whatever the settings
  say.
- **Provider methods never wait on the network.** The one exception is
  `getResource`'s bounded (10 s) P0 fetch. Nothing in the request path throws
  past the provider boundary.
- **Views follow the declared fields.** `src/ac/views.ts` generates each
  template's views from the fields its schema declares; a view never names
  an undeclared field. A new field needs a place in the detail layout (a
  test checks every field is placed once). Start every newline in generated
  view text at the beginning of its content (see REQUIREMENTS §4.4).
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
- **No version bumps in contributor changes.** There is no publish workflow
  and no npm token in CI: the maintainer bumps the version, adds the
  `CHANGELOG.md` entry, and publishes to npm by hand (with 2FA) from a clean
  checkout of a `main` commit whose CI run passed. Publish only a commit that
  has its own CI run: the App Store registry's plugin-CI check looks for one
  on the exact published commit. The App Store's Changelog tab shows GitHub
  Releases when the repo has any, and `CHANGELOG.md` otherwise: if you cut a
  GitHub Release, use the `CHANGELOG.md` entry as its body, not
  auto-generated notes.

## One change, one worktree, one session

- **Keep the primary checkout on `main`, clean and built.** A developer's local
  Signal K server usually loads the plugin by linking that checkout into its
  `node_modules` (see *Build / test / run*). Whatever is checked out and built there
  is what the server runs after its next restart, so it must only ever be
  merged code. Never switch branches in it to do work.
- **Do every change in its own `git worktree`** on a new branch from an
  up-to-date `main`, one change per worktree. Remove the worktree and delete
  the branch once the change has landed on `main`. Here a change lands by
  pushing it to `main` (below), from the worktree's branch, after its review.
- **Start each change in a fresh agent session.** Don't carry one long-lived
  session from change to change. This file and `REQUIREMENTS.md` are the
  project's memory: anything a later session needs to know (a rule, a decision,
  a trap you hit) goes into them as part of the change, never only into a
  session's context.

## Code review: every change, before it is pushed

Changes go straight to `main`, so a push here is a merge. Every change that
touches code therefore gets a fresh-context code review **before it is
pushed**. It costs no hosted review budget. A change
to documentation alone has no code to review; skip it.

The session that wrote a change reads its own intent into the diff, so the
review is done by someone else:

1. **Commit locally, don't push.** `npm test` passes. The review covers the
   unpushed commits, `origin/main..HEAD`. Check that the range holds only this
   change's commits and the working tree is clean.
2. **Hand it to a fresh reviewer.** Start a separate agent with an empty
   context, on the most capable model available. Make it a code reviewer
   covering correctness, readability, architecture, security and performance.
   Give it only:
   - the checkout path and the commit range;
   - what the change is for: the issue, or a one-line statement of intent, so
     it can judge whether the code does what was asked, not just style;
   - this file and `REQUIREMENTS.md`, as the rules the change must follow.

   **Never give it the author's reasoning**: no design notes, no "I did X
   because Y", no known limitations. They make the reviewer agree with the
   author. It works **read-only**: no edits, commits, pushes or installs. It
   may run `npm test` to check a finding.
3. **Get findings in a fixed shape**, most severe first: severity (Critical,
   Major, Minor or Nit), `path:line`, the problem and the input or state that
   triggers it, the suggested fix, and its confidence. "No findings" comes
   with a list of what was checked. Keep the report outside the repository.
4. **The authoring session triages.** It holds the context, so it verifies
   each finding against the code before acting; the reviewer read the diff
   cold and can be wrong. Every finding gets one disposition:
   - **Fix:** a new local commit, still before the push.
   - **Reject:** a one-line reason. Keep it: a hosted reviewer often raises
     the same point, and the rebuttal is already written.
   - **Ask the maintainer:** product or scope calls, not correctness.

   `npm test` must be green again after the fixes.
5. **A second round is the exception.** Review again only when the fixes were
   substantial: new logic or a changed approach, not nit cleanups. Two rounds
   at most.
6. **Report** one row per finding: severity, location, problem, and its
   disposition (fixed, rejected with the reason, or the question for the
   maintainer). Questions go first. Push only after that, with the
   maintainer's OK.
