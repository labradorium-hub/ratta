'use strict';
// One-command MCP registration helper for `ratta install --client <x>`.
// Pure text/logic lives here so it is unit-testable; bin/ratta.js wires CLI +
// optional --apply side effects (running `claude mcp add`, editing cordis yml).

const path = require("path");

function absMcpBin() {
  return path.join(__dirname, "..", "bin", "ratta-mcp.js");
}

function httpUrl({ url, host, port }) {
  if (url) return String(url).replace(/\/+$/, "");
  const h = host || "127.0.0.1";
  const p = port || 8791;
  return `http://${h}:${p}`;
}

/**
 * Build the registration for a client/transport. Returns {kind, text, argv?}.
 * kind: 'command' (a shell one-liner), 'argv' (runnable array), 'yaml'|'toml'|'json'.
 */
function buildRegistration({ client, transport = "stdio", url, host, port, token, mcpPath }) {
  const bin = mcpPath || absMcpBin();
  const base = httpUrl({ url, host, port });
  const tok = token || "<RATTA_TOKEN>";

  switch (client) {
    case "claude": {
      if (transport === "http") {
        const cmd = `claude mcp add --transport http ratta ${base}/mcp --header "Authorization: Bearer ${tok}"`;
        return { kind: "command", text: cmd };
      }
      const cmd = `claude mcp add ratta -- node ${bin}`;
      return { kind: "command", text: cmd, argv: ["claude", "mcp", "add", "ratta", "--", "node", bin] };
    }
    case "codex": {
      // ~/.codex/config.toml  (TOML mcp server table)
      const text =
        transport === "http"
          ? `[mcp_servers.ratta]\nurl = "${base}/mcp"\nhttp_headers = { Authorization = "Bearer ${tok}" }\n`
          : `[mcp_servers.ratta]\ncommand = "node"\nargs = ["${bin}"]\n`;
      return { kind: "toml", text };
    }
    case "dsh": {
      // cordis.patch.yml list item (mcp client row). Indentation matches the
      // existing ratta-mcp / rea-mcp rows in the host patch layer.
      const text = dshCordisRow({ transport, base, tok, bin });
      return { kind: "yaml", text };
    }
    default: {
      // cursor / generic: JSON mcpServers snippet
      const obj = transport === "http"
        ? { mcpServers: { ratta: { url: `${base}/mcp`, headers: { Authorization: `Bearer ${tok}` } } } }
        : { mcpServers: { ratta: { command: "node", args: [bin] } } };
      return { kind: "json", text: JSON.stringify(obj, null, 2) + "\n" };
    }
  }
}

// The cordis row block for DSH. `name` keys the MCP client; stdio or streamable-http.
function dshCordisRow({ transport, base, tok, bin }) {
  if (transport === "http") {
    return [
      "  - name: \"@deepseek-ai/dsh-mcp-client\"",
      "    config:",
      "      serverName: ratta",
      "      transport: http",
      "      url: " + JSON.stringify(`${base}/mcp`),
      "      headers:",
      "        Authorization: " + JSON.stringify(`Bearer ${tok}`),
    ].join("\n") + "\n";
  }
  return [
    "  - name: \"@deepseek-ai/dsh-mcp-client\"",
    "    config:",
    "      serverName: ratta",
    "      transport: stdio",
    "      command: " + JSON.stringify(process.execPath || "node"),
    "      args:",
    "        - " + JSON.stringify(bin),
  ].join("\n") + "\n";
}

const CORDIS_MARKER = /serverName:\s*ratta\b/;
const FENCE_START = "# >>> ratta-mcp >>>";
const FENCE_END = "# <<< ratta-mcp <<<";

// The fenced region regex (comment-delimited), for deterministic replace/remove.
const FENCE_RE = new RegExp(
  "[ \\t]*" + FENCE_START.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "[\\s\\S]*?" +
  FENCE_END.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "[ \\t]*\\n?", "m"
);

function fenced(rowText) {
  return `${FENCE_START}\n${rowText}${FENCE_END}\n`;
}

/**
 * Idempotently add (or refresh) the ratta row in a cordis.patch.yml text.
 * Returns { text, changed, action }. Never duplicates. Caller handles backup.
 * The row is fenced with comment markers so replace is exact and generic.
 */
function insertCordisRow(text, rowText, { replace = false } = {}) {
  const src = text || "";
  const block = fenced(rowText);
  const present = FENCE_RE.test(src) || CORDIS_MARKER.test(src);
  if (present && !replace) return { text: src, changed: false, action: "exists" };
  if (present && replace) {
    const stripped = src.replace(FENCE_RE, "").replace(/# ?>>> ratta[\s\S]*$/, "").trimEnd();
    return { text: stripped + "\n" + block, changed: true, action: "replaced" };
  }
  const sep = src.length && !/\n$/.test(src) ? "\n" : "";
  return { text: src + sep + block, changed: true, action: "added" };
}

module.exports = { buildRegistration, insertCordisRow, absMcpBin, httpUrl };
