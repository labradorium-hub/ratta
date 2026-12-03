'use strict';
// Codex CLI adapter. EXPERIMENTAL: built from the documented rollout format; there
// was no real `~/.codex/sessions` capture available to validate against, so this is
// TOLERANT — it recognizes common shapes and SKIPS anything it doesn't understand
// (never fabricates, never corrupts recall). Validate against a real capture.
//
// Codex writes rollout JSONL under ~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl with
// line objects like: {type, timestamp, payload:{type|role, ...}} (e.g. session_meta,
// event_msg user_message, response_item message/function_call/function_call_output,
// and older {role, content}).

const fs = require("fs");
const path = require("path");
const { makeTrace } = require("../model");
const { standardPaths } = require("./_paths");

function textFrom(content) {
  if (content == null) return "";
  if (typeof content === "string") return content;
  if (Array.isArray(content))
    return content.map((b) => (typeof b === "string" ? b : (b && (b.text || b.output_text || b.content)) || "")).join("").trim();
  if (typeof content === "object") return String(content.text || content.output_text || "");
  return "";
}

function toTs(line, i, base) {
  const t = line.timestamp != null ? line.timestamp : line.ts;
  if (typeof t === "number" && Number.isFinite(t)) return t;
  if (typeof t === "string") { const p = Date.parse(t); if (Number.isFinite(p)) return p; const n = Number(t); if (Number.isFinite(n)) return n; }
  return base + i * 1000;
}

// Normalize one parsed line -> 0 or 1 events (tolerant: unknown -> null).
function eventFromLine(line, i, base) {
  if (!line || typeof line !== "object") return null;
  const p = line.payload || line; // unwrap payload where present
  const type = (p.type || line.type || "").toLowerCase();
  const role = (p.role || line.role || "").toLowerCase();
  const ts = toTs(line, i, base);

  // user
  if (type === "user_message" || (role === "user")) {
    const text = p.message != null ? String(p.message) : textFrom(p.content != null ? p.content : line.content);
    if (!text.trim()) return null;
    return { kind: "prompt", role: "user", text, ts };
  }
  // assistant message
  if (role === "assistant" || type === "agent_message" || type === "assistant_message") {
    const text = p.message != null ? String(p.message) : textFrom(p.content != null ? p.content : line.content);
    if (!text.trim()) return null;
    return { kind: "response", role: "assistant", text, ts };
  }
  // tool / function call
  if (type === "function_call" || type === "local_shell_call" || type === "tool_call") {
    const name = p.name || line.name || "tool";
    const args = p.arguments != null ? String(p.arguments) : textFrom(p.args || line.content);
    return { kind: "tool", name, ok: true, text: args, ts, meta: { tool: name } };
  }
  if (type === "function_call_output" || type === "tool_output") {
    const out = p.output != null ? String(p.output) : textFrom(p.content);
    return { kind: "tool", name: p.name || "output", ok: true, text: out.slice(0, 4000), ts, meta: { output: true } };
  }
  // command-ish
  if (type === "command" || type === "exec") {
    return { kind: "command", name: String(p.cmd || p.command || "exec"), ok: true, ts, text: String(p.cmd || p.command || "") };
  }
  // Codex records per-turn token deltas as a token_usage_record event.
  if (type === "token_usage_record") {
    const uu = p.usage || {};
    return {
      kind: "meta", name: "token_usage", ts, meta: {
        usage: {
          input: uu.input_tokens || 0,
          output: uu.output_tokens || 0,
          cacheRead: uu.cached_input_tokens || 0,
          cacheWrite: uu.cache_write_input_tokens || 0,
          reasoning: uu.reasoning_output_tokens || 0,
          total: uu.total_tokens || 0,
        },
        model: p.model || line.model || undefined,
      },
    };
  }
  return null; // session_meta / token_count (cumulative) / unknown -> skip
}

/**
 * @param {Array<object>} lines parsed JSONL objects
 * @param {{sessionId?,cwd?,model?,sourcePath?,startedAt?,endedAt?}} meta
 */
function parseEvents(lines, meta = {}) {
  const base = Number.isFinite(Date.parse(meta.startedAt || "")) ? Date.parse(meta.startedAt) : Date.now();
  const events = [];
  for (let i = 0; i < lines.length; i++) {
    const e = eventFromLine(lines[i], i, base);
    if (e) events.push(e);
  }
  const times = events.map((e) => e.ts).filter(Number.isFinite);
  const start = times.length ? Math.min(...times) : base;
  const end = times.length ? Math.max(...times) : base;
  return makeTrace({
    harness: "codex",
    sessionId: meta.sessionId || "unknown",
    sourcePath: meta.sourcePath || "codex",
    cwd: meta.cwd || "unknown",
    startedAt: new Date(start).toISOString(),
    endedAt: new Date(end).toISOString(),
    model: meta.model || "unknown",
    events,
  });
}

function discover(roots) {
  if (roots == null) roots = standardPaths("codex");
  if (!Array.isArray(roots)) roots = [roots];
  const out = [];
  const walk = (dir) => {
    let names; try { names = fs.readdirSync(dir); } catch { return; }
    for (const n of names) {
      const p = path.join(dir, n);
      let st; try { st = fs.statSync(p); } catch { continue; }
      if (st.isDirectory()) walk(p);
      else if (n.endsWith(".jsonl")) out.push(p);
    }
  };
  for (const r of roots) {
    // accept a home dir (resolve .codex/sessions) or the sessions dir directly
    let dir = r.endsWith("sessions") ? r : path.join(r, ".codex", "sessions");
    if (!fs.existsSync(dir)) dir = r;
    if (fs.existsSync(dir)) walk(dir);
  }
  return out.sort().map((file) => ({ file, sessionId: path.basename(file).replace(/\.jsonl$/, "") }));
}

function parseSession(file, meta = {}) {
  const lines = [];
  let cwd, model, startedAt, session_id;
  try {
    for (const raw of fs.readFileSync(file, "utf8").split("\n")) {
      if (!raw.trim()) continue;
      let obj; try { obj = JSON.parse(raw); } catch { continue; }
      const p = obj.payload || obj;
      if ((p.type || obj.type || "") === "session_meta") {
        if (p.cwd) cwd = p.cwd; if (obj.cwd) cwd = obj.cwd;
        if (p.session_id || p.id) session_id = p.session_id || p.id;
        const t = obj.timestamp || p.timestamp; if (t) startedAt = t;
      }
      if (!model && (obj.model || p.model)) model = obj.model || p.model; // real codex records model on response lines
      lines.push(obj);
    }
  } catch { return null; }
  return parseEvents(lines, {
    sessionId: meta.sessionId || session_id || path.basename(file).replace(/\.jsonl$/, ""),
    sourcePath: file, cwd, model, startedAt,
  });
}

module.exports = { discover, parseEvents, parseSession };
