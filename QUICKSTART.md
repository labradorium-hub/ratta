# Quickstart

5 minutes from clone to "my agent remembers me".

## 1. Run it (no install, no dependencies)

```bash
git clone https://github.com/labradorium-hub/ratta && cd ratta
```
Node **≥ 18** is the only requirement.

## 2. Detect your harnesses and write a config

```bash
node bin/ratta.js init
```
Prints which agent tools it found on this machine and writes a starter
`~/.ratta/config.json`. Add your markdown folders to `notes.roots` if you have them.

## 3. Capture

```bash
node bin/ratta.js ingest all      # or: ingest claude | dsh | antigravity | notes
```

## 4. Use it

```bash
node bin/ratta.js search "the bug I fixed in <thing>"
node bin/ratta.js distill         # build knowledge cards from history
node bin/ratta.js knowledge       # list them
```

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
