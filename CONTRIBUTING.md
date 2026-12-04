# Contributing

Ratta is dependency-free Node (≥18). Run tests with `node --test` — no install step.

## Adding a harness adapter
1. Look at a real sample of that tool's on-disk session files first — **do not invent a
   schema** (the whole model hinges on faithful normalization).
2. Add `src/adapters/<harness>.js` exporting:
   - `discover(roots)` → list of sessions to ingest
   - `parseEvents(...)` / `parseSession(...)` → a canonical `Trace` via `makeTrace()`
   - Standard default location in `src/adapters/_paths.js` (`standardPaths`).
3. Wire the CLI target in `bin/ratta.js` (`ingest <harness>`) + a test with **real**
   fixtures under `test/fixtures/<harness>/`.
4. Keep events mapped to the shared kinds (`prompt/response/tool/command/file/approval/meta`)
   and `ts` as epoch-ms numbers, so search/distill work unchanged.

Events are content-addressed by `(harness, sessionId)`, so ingest is idempotent —
a real sample file + its test is the safest way to prove correctness.

## Notes
- A harness's history isn't always files: **OpenCode** stores everything in one SQLite DB,
  read with the Node stdlib `node:sqlite` (see `src/adapters/opencode.js`) — still zero deps.
- Shared, single-source subsystems to reuse rather than duplicate: `src/security.js`
  (rules + correlations, user-extensible via `~/.ratta/security-rules/`), `src/keys.js`
  (fuzzy card identity), `src/dashboard.js` (HTML + JSON lenses), `src/aggregate.js`
  (per-trace index rollups), and the `*-state.json` ledgers for incremental ingest/distill.
- Add a `node:test` file per feature (grounded on a real fixture); `node --test` must stay green.
