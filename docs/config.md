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
  "antigravity": { "roots": [] }      // extra brain dirs beyond the default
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

Standard harness locations (used when you pass no root) are per-OS in
[`src/adapters/_paths.js`](../src/adapters/_paths.js): `~/.claude/projects`,
`~/.dsh/sessions`, `~/.codex/sessions`, `~/.gemini/antigravity/brain`, Cursor's
`workspaceStorage`. Override any of them with a flag (`--claude-root`, `--dsh-root`,
`--notes-root`, `--antigravity-root`), env, or config.

## Secrets

Put tokens in env or a mode-`0600` config file — **never commit them**. When a token
is set, every HTTP request except `GET /healthz` must send
`Authorization: Bearer <token>`.
