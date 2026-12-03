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
- **Pluggable distillation provider** — optionally use an LLM (local or API) for richer
  cards, instead of the built-in heuristics only.
- **De-dup / identity across devices** — correlate the same person's sessions across
  machines (shared vault / repo push already overlaps content).
- **Dashboard hardening** — the read-only dashboard/sharing are LAN-trust (no auth on the
  read path); add optional token-gated or signed share links + retention before any public
  exposure.
- **Retention & export** — prune policy, JSONL export/import, redaction hooks.

## Non-goals
- Not a vector DB (substring/token recall is the default; embeddings are optional later).
- Not a SaaS — local-first, self-hosted.
