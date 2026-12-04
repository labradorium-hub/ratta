# Configuration

Precedence everywhere: **CLI flag > environment variable > config file > built-in default.**

## Config file

Searched in this order (first hit wins):
1. `$RATTA_CONFIG`
2. `$RATTA_HOME/config.json`  (default `~/.ratta/config.json`, written by `ratta init`)
3. `<repo>/ratta.config.json`

Shape (all optional):

```jsonc
{
  "home": "~/.ratta",                 // store location
  "hub":  { "host": "127.0.0.1", "port": 8791, "token": "…" },
  "notes": { "roots": ["/path/notes", "/more/notes"] },   // markdown folders
  "antigravity": { "roots": [] },     // extra brain dirs beyond the default
  "llm": { "url": "http://127.0.0.1:8010/v1", "model": "auto", "key": "" }  // distill --llm
}
```

## Environment variables

| Variable | Meaning |
|---|---|
| `RATTA_HOME` | Store directory (default `~/.ratta`) |
| `RATTA_CONFIG` | Path to a config file |
| `RATTA_NOTES_ROOTS` | Colon- or comma-separated markdown roots for `ingest notes|all` |
| `RATTA_ANTIGRAVITY_ROOTS` | Colon/comma-separated Antigravity brain roots |
| `RATTA_MCP_TOKEN` | Bearer token for the HTTP hub (`/healthz` is exempt) |
| `RATTA_MCP_HOST` / `RATTA_MCP_PORT` | Hub bind host/port (default `127.0.0.1` / `8791`) |
| `RATTA_SHIP_URL` / `RATTA_SHIP_TOKEN` | Defaults for `ratta ship --to/--token` |
| `RATTA_LLM_URL` / `RATTA_LLM_MODEL` / `RATTA_LLM_KEY` | Endpoint for `distill --llm` (any OpenAI-compatible server; default `http://127.0.0.1:8010/v1`) |
| `RATTA_OPENCODE_DB` | Explicit path to the OpenCode SQLite DB (else the XDG-data default is used) |

Standard harness locations (used when you pass no root) are per-OS in
[`src/adapters/_paths.js`](../src/adapters/_paths.js): `~/.claude/projects`,
`~/.dsh/sessions`, `~/.codex/sessions`, `~/.gemini/antigravity/brain`,
`~/.cursor/projects/…/agent-transcripts`, and OpenCode's
`~/.local/share/opencode/opencode.db`. Override any with a flag (`--claude-root`,
`--dsh-root`, `--codex-root`, `--notes-root`, `--antigravity-root`, `--opencode-root`),
env, or config.

## Local state (all under `RATTA_HOME`)

| Path | Written by | Purpose |
|---|---|---|
| `traces/*.jsonl` + `index.json` | `ingest` | canonical traces + search/aggregate index |
| `knowledge/*.json` | `distill` | distilled cards (each tagged `method` + `status`) |
| `approvals.json` | `knowledge approve/reject` | card review state; **survives re-distill** |
| `distill-state.json` | `distill --llm` | per-session content hash → incremental re-distill |
| `ingest-state.json` | `ingest` | per-source mtime+size → skip unchanged (`--refresh`) |
| `shares.json` | `share` | read-only dashboard share links |
| `security-rules/*.json` | you | extra single-event security rules, mtime-cached (`ratta security list`) |

Nothing outside `RATTA_HOME` is ever written; harness/session dirs are read-only.

## Secrets

Put tokens in env or a mode-`0600` config file — **never commit them**. When a token
is set, every HTTP request except `GET /healthz` must send
`Authorization: Bearer <token>`.
