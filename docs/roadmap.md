# Roadmap

What's shipped vs planned for Ratta as a general asset.

## Shipped
- Canonical trace/event model + JSONL store + compact index (`searchText` blob) for fast
  search over large corpora.
- Adapters: **Claude Code**, **DSH**, **Antigravity** (task+plan), **generic markdown notes**.
- Search + heuristic `distill` (error→fix, workflow, convention, file-hotspot cards).
- MCP server: **stdio** and **authenticated HTTP** (`/mcp`, `/ingest`, `/healthz`).
- CLI: `ingest`/`ship`/`traces`/`show`/`search`/`distill`/`knowledge`/`status`/`init`.
- Optional `ratta.config.json` + per-OS standard harness discovery; `ratta init`.
- **`ratta install --client <claude|dsh|codex|cursor|generic>`** — one-command recall wiring
  (stdio/HTTP; `--apply` runs `claude mcp add` / edits cordis.patch.yml idempotently).
- **Web-chat capture** — `src/webchat.js` normalizer (unit-tested) + MV3 `extension/` +
  `ratta ingest webchat --from <json>` for claude.ai / ChatGPT web.
- **Codex + Cursor adapters** — shipped and validated against real captures (see below).
- **Web dashboard** (beacon-style) — read-only UI at the hub root: stats, full-text search
  across sessions/notes/cards, a Knowledge browser, and per-session **lens tabs** (Activity ·
  Files · Tools/MCP · Approvals · Failures · Security · Tokens).
- **Token capture** — real per-turn usage read from each harness's own fields (Claude
  `message.usage`, DSH `assistant/message.data.usage`, Codex `token_usage_record`) → Tokens
  lens shows input / cache-read / cache-write / output / reasoning / total + per-model. Cost
  is shown only when the harness records it (Ratta never estimates). Skills are not a
  distinct captured channel yet.
- **Share links** — stable read-only session URLs (`/s/<code>`) via `ratta share`, the
  dashboard "Copy share link" button, or `POST /api/share`; `ratta shares` / `ratta unshare`
  manage them (stored in `~/.ratta/shares.json`).
- **Beacon-parity pass** (tested against agent-beacon's real source): an aggregate **summary**
  (`/api/summary` — events/failed-tools/denied-approvals/top tools·commands·files/by-kind·model),
  a global **token rollup + coverage honesty** (`/api/tokens` — which harnesses actually report
  tokens, derived not hardcoded), richer **search filters** (model / event-kind / cwd / since /
  until), session **event-count + first-prompt** in the list, an **MCP-tool split** lens
  (`mcp__<server>__<tool>`), a **security engine** (22 built-in single-event + **12 declarative correlation** rules, **user-extensible** via `~/.ratta/security-rules/*.json`, mtime-cached — `ratta security list`) with **OWASP-LLM category + severity +
  posture** per rule, a **cross-session findings** endpoint (`/api/findings`) and a rule
  **catalog** (`/api/security-rules`), **around-event replay** (`/api/event?session&num&window`
  + a click-to-replay focus view), a **span-tree Timeline** (`/api/spans`), session **branch + day-span is_recurring** detail, `ratta skills
  install|plugin` (drop-in `~/.claude/skills` + a Beacon-style multi-runtime plugin bundle),
  and the `ratta_get` / `ratta_knowledge_context` MCP tools. All aggregate rollups read
  **precomputed per-trace index aggregates** (`src/aggregate.js`) so the overview is ~0.1s over
  850+ traces, not a full re-read. Ingest is a **single batched index write** (`store.ingestMany`)
  — O(n) over the corpus, not O(n²) read-rewrite-per-trace — and a **source ledger**
  (`~/.ratta/ingest-state.json`, mtime+size) **skips re-parsing unchanged sources**, so a warm
  `ingest all` re-parses only what changed (`--refresh` forces a full pass). Cold full ingest of
  ~850 sessions is ~50s (parse-bound); a warm no-change run is ~20s — now bounded by CIFS
  directory traversal, not parsing.
- **Local-model distillation** (`ratta distill --llm`) — `src/llm.js` (a stdlib OpenAI-compatible
  client with a bounded recovery window) + `src/distill-llm.js` send each session's digest to a
  local engine (e.g. flash-next/Orca) with a Beacon-style rubric, and emit **graded, high-value**
  knowledge cards (confidence-gated, low-value noise dropped, tagged `method:"llm"`), merged over
  the heuristic set. Optional + fallback-safe: if the engine is down, heuristics stand and distill
  never fails. **Curated + incremental**: cards carry a review `status` (heuristic=approved, LLM=candidate) persisted in `~/.ratta/approvals.json` so re-distill keeps reviews; `ratta knowledge candidates|approve|reject [--all --min-confidence C --type T]`, `skills … --approved-only`, `--only-llm`, and `~/.ratta/distill-state.json` content-hashes so `--llm` re-distills only new/changed traces (`--full` to regenerate).
- 100% Node-stdlib tests (`node --test`), no runtime dependencies.

## Planned
- **Codex CLI adapter** — shipped and **VALIDATED** against a real `~/.codex/sessions`
  capture (ran Codex 0.173 against a local OpenAI-compatible `/responses` provider).
- **Cursor adapter** — shipped and **VALIDATED** against a real `~/.cursor/projects/…
  /agent-transcripts/*.jsonl` capture (installed Cursor 3.32 and ran a chat). It parses
  the `{role, message:{content:[{type,text}]}}` transcript and reads the embedded
  `<timestamp>`; the VS Code sqlite stores are intentionally NOT used (exclusively locked
  while Cursor runs + version-fragile). Note: assistant/tool lines appear in the transcript
  as Cursor flushes them, so a brand-new empty-window chat may show only the first prompt.
- **Web-chat extension hardening** — MV3 extension shipped; DOM selectors for
  claude.ai/ChatGPT are best-effort and will drift. (Phone-native apps remain out of
  reach without an on-device collector.)
- **`ratta install --client`** — shipped (claude/dsh apply; codex/cursor/generic emit
  config snippets). Auto-apply writers for more clients are future work.
- **LLM-distillation** — incremental re-distill + the candidate/approve/reject review flow + a
  tuned rubric (≤4 cards/session, scope-tagged, actionable) + **fuzzy cross-session de-dup**
  (`src/keys.normKey` — re-phrased lessons collapse to one identity) ship. Remaining: batching for
  very large corpora and quality scoring of the cards themselves.
- **Correlation-rule growth** — 12 declarative correlation rules ship via a tiny predicate
  matcher (`seq`/`evMatch`) + user-rule loading; Beacon ships ~99 CEL rules. Growing the built-in
  set and supporting user **correlation** specs (not just single-event regex) is future work.
- **De-dup / identity across devices** — correlate the same person's sessions across
  machines (shared vault / repo push already overlaps content).
- **Dashboard hardening** — the read-only dashboard/sharing are LAN-trust (no auth on the
  read path); add optional token-gated or signed share links + retention before any public
  exposure.
- **Retention & export** — prune policy, JSONL export/import, redaction hooks.

## Where Ratta deliberately differs from agent-beacon
Beacon is a much larger, partly-enterprise product; Ratta is a zero-dependency local rival and
does NOT fake these (they need hosted services or a 20× codebase): Beacon Cloud forwarding +
OTel collector + SIEM destination packs (Splunk/Datadog/Elastic/Sentinel/…), the policy-
enforcement seam, the `intel.beacon.sh` MCP/skill reputation index, cross-runtime session
*handoff*, git-commit↔session linking, ~27 harness adapters (Ratta ships 7: DSH, Claude Code,
Codex, Cursor, Antigravity, OpenCode (its SQLite store via Node stdlib `node:sqlite`), notes +
web-chat), and a **strictly sandboxed custom-lens system**
with a versioned `beacon.lens.v1` data contract. Beacon's *distillation* is LLM-backed via a
paid external evaluator; **Ratta now closes that gap locally** with `distill --llm` (your own
engine, no paid service, falls back to heuristics when the engine is down) — so the one
substantive quality gap is addressed on Ratta's local-first terms. On the local
dashboard/CLI surface that Ratta targets, the **Beacon-parity pass** above now matches the
day-to-day features (summary, tokens + coverage, lenses, OWASP security findings, around-event
replay, skills→plugin, share links, search, local-model distillation).

## Non-goals
- Not a vector DB (substring/token recall is the default; embeddings are optional later).
- Not a SaaS — local-first, self-hosted.
