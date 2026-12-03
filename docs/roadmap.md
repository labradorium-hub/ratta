# Roadmap

What's shipped vs planned for Ratta as a general asset.

## Shipped
- Canonical trace/event model + JSONL store + compact index (`searchText` blob) for fast
  search over large corpora.
- Adapters: **Claude Code**, **DSH**, **Antigravity** (task+plan), **generic markdown notes**.
- Search + heuristic `distill` (error→fix, workflow, convention, file-hotspot cards).
- MCP server: **stdio** and **authenticated HTTP** (`/mcp`, `/ingest`, `/healthz`).
- CLI: `ingest`/`ship`/`traces`/`show`/`search`/`distill`/`knowledge`/`status`/`init`.
- Optional `ratta.config.json` + per-OS standard harness discovery.
- 100% Node-stdlib tests (`node --test`), no runtime dependencies.

## Planned (each needs real sample data to avoid inventing schemas)
- **Codex CLI adapter** — `~/.codex/sessions` JSONL (needs samples).
- **Cursor adapter** — VS Code-fork `workspaceStorage` (sqlite `state.vscdb` + chat store).
- **Web-chat browser extension** — MV3 content script for claude.ai / ChatGPT web that
  posts conversations to `/ingest` (covers the cloud-chat gap; phone-native apps still
  limited). See `capture` pattern in the README "Supported harnesses" table.
- **`ratta install --client {claude|dsh|codex|…}`** — one-command MCP registration into
  each agent's config (currently you add it yourself).
- **Pluggable distillation provider** — optionally use an LLM (local or API) for richer
  cards, instead of the built-in heuristics only.
- **De-dup / identity across devices** — correlate the same person's sessions across
  machines (shared vault / repo push already overlaps content).
- **Dashboard** — browse/search traces + cards in the browser (Beacon-style).
- **Retention & export** — prune policy, JSONL export/import, redaction hooks.

## Non-goals
- Not a vector DB (substring/token recall is the default; embeddings are optional later).
- Not a SaaS — local-first, self-hosted.
