# Multi-device hub & deploy patterns

Ratta works on a single machine out of the box. To make **one brain** shared by agents
on many devices, run a **hub** and move other machines' history into it.

## Run the hub (one machine)

```bash
RATTA_MCP_TOKEN=<secret> node bin/ratta-mcp.js --http --host 0.0.0.0 --port 8791
# endpoints: POST /mcp (JSON-RPC), POST /ingest (push traces), GET /healthz,
#            GET / (dashboard) + GET /api/* + GET /s/:code (read-only share links)
```
Make it a service (systemd/launchd) with the token from an env file. Keep it LAN/tailnet
trusted, or front it with TLS + auth before exposing publicly.

## Two ways to get a device's history in — pick by reachability

> The Ratta capture principle: capture happens **where the transcript is written.**

- **Push (device → hub):** the device can reach the hub (or GitHub) but the hub can't
  reach the device.
  ```bash
  node bin/ratta.js ship all --to http://HUB:8791 --token <secret>
  ```
  Schedule it (cron/launchd). For a machine that can't run Node (e.g. an MDM-locked
  laptop), push the session files to a git repo and have the hub pull — see below.

- **Pull (hub → device):** the hub can SSH into the device; normalize on the hub. Nothing
  is installed on the device.

### Example pull (hub SSHes into a device and ingests)

`scripts/pull-example.sh` mirrors this idea: SSH to the device, base64-pack the harness
files, stage them locally (handling the source OS path separators), then `ratta ingest`.
Adapt the host alias and paths. Idempotent by `(harness, sessionId)`.

### Example push-via-git (locked device, no Node)

The device pushes `~/.claude/projects/*.jsonl` to a private git repo with a plain shell
job + user scheduler; the hub `git pull`s that repo and runs `ratta ingest claude`
against it. All normalization stays on the hub; the locked device needs only `git`.

## Recall on the device

Once history is central, any device's agent gets memory by registering the hub as an
HTTP MCP server (see README). A device's own DSH/server-hosted sessions are already in
the hub if that server is the hub.

## Refresh cadence

Capture is point-in-time — run `ingest` (or your pull/push job) on a timer, and
`ratta distill` periodically. Both are now **incremental and cheap to run often**: `ingest`
skips sources unchanged since last time (`--refresh` to force), and `distill --llm` only
re-grades new/changed sessions. Search itself needs no refresh (the hub reads the store
index per request).
