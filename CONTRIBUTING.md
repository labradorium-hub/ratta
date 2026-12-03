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
