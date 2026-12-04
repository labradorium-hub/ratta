<p align="center"><img src="brand/ratta-banner-1280x640.png" width="100%" alt="Ratta — local-first memory for your AI agents"></p>

# Ratta

**Local-first, cross-harness memory for AI coding agents.**

You run agents across several tools and machines — Claude Code, Codex, Cursor,
Antigravity, OpenCode, DSH, … Every one solves the same little problems and then forgets them,
and none of them tells the others. **Ratta gives them one shared memory**: it captures
the history of your agent sessions (and your own notes), distills reusable knowledge,
and serves it back to whichever agent you're using — so **a problem one agent solved
doesn't have to be re-learned by another.**

- **Local-first.** The memory is a folder on your machine (`~/.ratta`). No cloud needed.
- **Zero dependencies.** Pure Node standard library (`node:test`, `node:sqlite`, …). Clone and run.
- **Cross-harness.** Normalizes each tool's private session format into one trace/event model.
- **Serves your agents over MCP** (stdio + HTTP) **and a CLI**, so they can recall before answering.

---

## How it works

```
 capture                    store                  recall
┌─────────────┐   ┌──────────────────────┐   ┌─────────────────────────┐
│ adapters:   │→  │ ~/.ratta/traces/*.json│→  │ MCP tools (search/      │
│ claude,     │   │ index.json (searchable│   │ knowledge/recent) +     │
│ codex,cursor│   │ searchText blob)      │   │ CLI `ratta search` +    │
│ dsh,antigrav│   │ knowledge/*.json cards│   │ HTTP hub for other devs │
│ notes,.md   │   └──────────────────────┘   └─────────────────────────┘
└─────────────┘        distill: traces→cards
```

1. **Capture** — adapters read each harness's on-disk session files and your markdown
   notes, and normalize them into a canonical **Trace** (header + typed events).
2. **Store** — traces are written as JSONL under `RATTA_HOME` (default `~/.ratta`) plus a
   compact index so search stays fast as the corpus grows.
3. **Distill** — `ratta distill` pulls reusable **knowledge cards** out of the traces
   (error→fix, workflows, conventions, file hotspots).
4. **Recall** — agents call the MCP tools (`ratta_search`, `ratta_knowledge`,
   `ratta_recent`); you can also search from the CLI or over an authenticated HTTP hub
   shared across devices.

> **The one rule:** Ratta captures a session **wherever its transcript is written.**
> If a harness logs to disk on a machine Ratta can read (directly or via a push/pull),
> it's captured. Cloud-only chat apps (claude.ai / ChatGPT) have no local file, so Ratta
> ships an MV3 **browser extension** (`extension/`) to capture them into the hub.

---

## Quickstart

```bash
git clone https://github.com/labradorium-hub/ratta && cd ratta
node bin/ratta.js init            # detect installed harnesses + write a starter config
node bin/ratta.js ingest all      # capture what it found
node bin/ratta.js install --client claude --apply   # register recall in Claude Code
node bin/ratta.js search "how I set up the mcp server"
node bin/ratta.js distill         # build knowledge cards
node bin/ratta.js knowledge       # read them
```

See **[QUICKSTART.md](QUICKSTART.md)** for wiring it into your agents.

---

## Give your agents recall (MCP)

Ratta speaks **MCP** (Model Context Protocol). Register it once per agent:

- **Claude Code** (stdio, local machine):
  ```bash
  claude mcp add ratta -- node /abs/path/ratta/bin/ratta-mcp.js
  ```
- **Any agent on another device** (HTTP hub on a shared machine):
  ```bash
  node bin/ratta-mcp.js --http --host 0.0.0.0 --port 8791    # token via RATTA_MCP_TOKEN
  # then register in that agent pointing at http://HOST:8791/mcp  (Bearer token)
  ```
  Endpoints: `POST /mcp` (JSON-RPC), `POST /ingest` (push traces), `GET /healthz`.
- **DSH** and other MCP-capable harnesses: add the same stdio/HTTP server to their MCP config.

The MCP tools:

| Tool | Purpose |
|---|---|
| `ratta_search {query, harness?, limit?}` | rank past sessions + knowledge for a query (loads the whole store server-side) |
| `ratta_knowledge {type?}` | list distilled cards |
| `ratta_recent {harness?, limit?}` | most recent captured sessions |

---

## Configuration

One JSON file, or environment variables (precedence: **flag > env > config > default**).
Run `ratta init` to generate a starter. Full reference: **[docs/config.md](docs/config.md)**.

```jsonc
{
  "home": "~/.ratta",
  "hub": { "host": "127.0.0.1", "port": 8791, "token": "…" },
  "notes": { "roots": ["/path/to/markdown/notes"] },
  "antigravity": { "roots": [] }
}
```

```bash
export RATTA_HOME=~/.ratta
export RATTA_NOTES_ROOTS=/path/notes:/another      # colon- or comma-separated
export RATTA_MCP_TOKEN=<secret>                    # protects the HTTP hub
```

---

## Supported harnesses

| Harness | Source | Status |
|---|---|---|
| **Claude Code** | `~/.claude/projects/<slug>/<uuid>.jsonl` | ✅ shipped |
| **DSH** (DeepSeek Harness) | `~/.dsh/sessions/…/session.v3.jsonl.zstd` | ✅ shipped |
| **Antigravity** (VS Code/Gemini fork) | `~/.gemini/antigravity/brain/<id>/{task.md, implementation_plan.md}` | ✅ shipped (task+plan; no chat transcript exists) |
| **Generic markdown notes** | any folder(s) of `.md` | ✅ shipped (frontmatter + heading events) |
| **Codex CLI** | `~/.codex/sessions/YYYY/MM-DD/rollout-*.jsonl` | ✅ shipped — **validated** against a real Codex capture (session_meta / event_msg / response_item; numeric ts; model+cwd extracted) |
| **Cursor** | `~/.cursor/projects/<proj>/agent-transcripts/<id>/<id>.jsonl` | ✅ shipped — **validated** against a real capture (`{role,message:{content:[{type,text}]}}`; `<timestamp>` → epoch-ms; prompt/response/tool; ignores the locked sqlite stores) |
| **Web chat (claude.ai / ChatGPT)** | browser | ✅ shipped via MV3 extension (`extension/`) + `ratta ingest webchat --from` (DOM selectors are best-effort) |

One-command recall wiring: `ratta install --client <claude|dsh|codex|cursor|generic> [--http] [--apply]`.

Adapters are small, isolated modules in [`src/adapters/`](src/adapters/) — adding a
harness = one file + fixtures + tests. See **[docs/roadmap.md](docs/roadmap.md)**.

---

## Collecting from other machines

Ratta is local-first but works great as a **hub**: run the HTTP server on one machine,
and every other device **pushes** its history to `/ingest` (`ratta ship`) or that machine
is **pulled** by a small collector. The `scripts/` folder ships an example pull/push
pattern (SSH-pull where the hub can reach the box; git-push where it can't).
See **[docs/deploy-hub.md](docs/deploy-hub.md)**.

---

## Privacy & safety

- Everything lives in `RATTA_HOME`; nothing leaves your network unless you run the hub.
- Ratta **only reads** harness/session directories; it writes only under `RATTA_HOME`.
- The HTTP hub is **token-gated** (`Authorization: Bearer`). Treat it as LAN-trust; put it
  behind TLS/auth if you expose it. Secrets belong in env/config, never in git.

## Development

```bash
node --test          # 100% stdlib tests, no install step
```
Layout: `src/` engine (model, adapters, store, search, distill, recall, mcp),
`bin/` CLI + MCP server, `test/` fixtures + node:test.

## License

[MIT](LICENSE).
