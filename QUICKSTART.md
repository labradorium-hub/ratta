# Quickstart

5 minutes from clone to "my agent remembers me".

## 1. Run it (no install, no dependencies)

```bash
git clone https://github.com/labradorium-hub/ratta && cd ratta
```
Node **≥ 18** is the only requirement (**≥ 22** also enables the OpenCode SQLite adapter,
which uses the stdlib `node:sqlite` and degrades gracefully below that).

## 2. Detect your harnesses and write a config

```bash
node bin/ratta.js init
```
Prints which agent tools it found on this machine and writes a starter
`~/.ratta/config.json`. Add your markdown folders to `notes.roots` if you have them.

## 3. Capture

```bash
node bin/ratta.js ingest all      # or: ingest claude | dsh | antigravity | opencode | notes
```
Capture is **incremental**: a source whose file changed since the last run is re-parsed and
everything else is skipped (ledger in `~/.ratta/ingest-state.json`). Add `--refresh` to force
a full re-parse. The index is written **once** per run, not once per trace.

## 4. Use it

```bash
node bin/ratta.js search "the bug I fixed in <thing>"
node bin/ratta.js distill         # build knowledge cards from history
node bin/ratta.js knowledge       # list them
node bin/ratta.js skills export   # turn approved knowledge into Agent Skills (SKILL.md)
```

Optional, higher-quality cards: grade distillation with a **local model** (any OpenAI-compatible
endpoint) and **review** the result before it ships:
```bash
node bin/ratta.js distill --llm --llm-url http://127.0.0.1:8010/v1   # LLM cards arrive as candidates
node bin/ratta.js distill --llm --only-llm    # curated LLM cards only (drop heuristics)
node bin/ratta.js distill --llm --all-traces  # grade everything (default caps at 40/session)
node bin/ratta.js knowledge candidates                              # see what needs review
node bin/ratta.js knowledge approve --all --min-confidence 0.8      # promote the good ones
```

## 4b. See it in the browser (optional)

```bash
node bin/ratta-mcp.js --http --host 127.0.0.1 --port 8791    # then open http://127.0.0.1:8791
```
The dashboard gives you per-harness overview, session lenses (Activity, **Timeline**, Files,
Tools, MCP, Approvals, Failures, **Security**, Tokens), around-event replay, cross-session
security findings (`ratta security list` for the rule set), and read-only share links.

## 5. Wire recall into your agent

- **Claude Code:** `claude mcp add ratta -- node "$PWD/bin/ratta-mcp.js"`
- **DSH / other MCP clients:** add the same stdio server to their MCP config.
- **Other devices:** run the hub once and register it remotely:
  ```bash
  RATTA_MCP_TOKEN=secret node bin/ratta-mcp.js --http --host 0.0.0.0 --port 8791
  # on the agent:
  claude mcp add --transport http ratta http://HUB:8791/mcp --header "Authorization: Bearer secret"
  ```

Now just ask your agent something you know you've solved before — it will search
its own past and your notes first.

## Keep it fresh

Capture is point-in-time; set a cron/timer (or a launchd/systemd job) to run
`ratta ingest all` periodically, and `ratta distill` now and then. See
[docs/deploy-hub.md](docs/deploy-hub.md) for the multi-device pattern.
