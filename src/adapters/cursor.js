'use strict';
// Cursor adapter. Cursor (a VS Code/Gemini-lineage fork) writes its agent
// conversation as JSONL under:
//   ~/.cursor/projects/<project>/agent-transcripts/<threadId>/<threadId>.jsonl
// Each line: { role, message: { content: [ {type:"text", text}, ... ] } } (verified
// against a real capture 2026-12-03). This is the reliable, un-locked source — the
// VS Code sqlite stores (globalStorage/workspaceStorage state.vscdb, AgentStores
// index.sqlite) are exclusively locked while Cursor runs and version-fragile, so we
// do not depend on them. Assistant/tool turns appear in these files as Cursor flushes
// them; a brand-new "empty-window" chat may show only the first prompt until a reply
// is written.

const fs = require("fs");
const path = require("path");
const { makeTrace } = require("../model");
const { standardPaths } = require("./_paths");

function textFromContent(content) {
  if (content == null) return "";
  if (typeof content === "string") return content;
  if (Array.isArray(content))
    return content
      .map((b) => (typeof b === "string" ? b : (b && (b.text || b.content)) || ""))
      .filter(Boolean)
      .join("\n")
      .trim();
  return String(content);
}

// Extract epoch-ms if the text embeds a <timestamp>...</timestamp> (Cursor does),
// else fall back to base + i.
function tsFrom(line, i, base) {
  const raw = line.timestamp || line.ts;
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  if (typeof raw === "string") { const p = Date.parse(raw); if (Number.isFinite(p)) return p; const n = Number(raw); if (Number.isFinite(n)) return n; }
  const text = textFromContent(line.message && line.message.content) || String(line.text || "");
  const m = /<timestamp>([^<]+)<\/timestamp>/i.exec(text);
  if (m) { const p = Date.parse(m[1]); if (Number.isFinite(p)) return p; }
  return base + i * 1000;
}

/**
 * @param {Array<object>} lines parsed JSONL objects
 * @param {{sessionId?,cwd?,model?,sourcePath?,startedAt?}} meta
 */
function parseEvents(lines, meta = {}) {
  const base = Number.isFinite(Date.parse(meta.startedAt || "")) ? Date.parse(meta.startedAt) : Date.now();
  const events = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line || typeof line !== "object") continue;
    const role = (line.role || "").toLowerCase();
    const content = line.message && line.message.content != null ? line.message.content : line.content;
    const text = textFromContent(content);
    const ts = tsFrom(line, i, base);
    // tool-ish blocks (Cursor records tool calls as typed content parts)
    if (Array.isArray(content)) {
      for (const b of content) {
        if (b && /tool|function|command|shell/i.test(String(b.type || ""))) {
          events.push({ kind: "tool", name: b.name || b.tool || "tool", ok: true, text: textFromContent(b.input || b.content || b), ts });
        }
      }
    }
    if (!text.trim()) continue;
    if (role === "user") events.push({ kind: "prompt", role: "user", text, ts });
    else if (role === "assistant") events.push({ kind: "response", role: "assistant", text, ts });
    else if (role && role !== "system") events.push({ kind: "meta", role: undefined, text, ts, meta: { role } });
  }
  const times = events.map((e) => e.ts).filter((t) => Number.isFinite(t));
  const start = times.length ? Math.min(...times) : base;
  const end = times.length ? Math.max(...times) : base;
  return makeTrace({
    harness: "cursor", sessionId: meta.sessionId || "unknown", sourcePath: meta.sourcePath || "cursor",
    cwd: meta.cwd || "unknown", startedAt: new Date(start).toISOString(), endedAt: new Date(end).toISOString(),
    model: meta.model || "unknown", events,
  });
}

// Find agent-transcript JSONL files under roots (project dirs or the projects root).
function discover(roots) {
  if (roots == null) roots = standardPaths("cursor");
  if (!Array.isArray(roots)) roots = [roots];
  const files = [];
  const walk = (dir) => {
    let names; try { names = fs.readdirSync(dir); } catch { return; }
    for (const n of names) {
      const p = path.join(dir, n);
      let st; try { st = fs.statSync(p); } catch { continue; }
      if (st.isDirectory()) walk(p);
      else if (n.endsWith(".jsonl")) files.push(p);
    }
  };
  for (const r of roots) {
    let base = r;
    if (!r.endsWith("projects")) { const alt = path.join(r, ".cursor", "projects"); if (fs.existsSync(alt)) base = alt; }
    if (fs.existsSync(base)) walk(base);
  }
  // keep only agent-transcript threads
  return [...new Set(files)]
    .filter((f) => f.includes("agent-transcripts"))
    .sort()
    .map((file) => ({ file, sessionId: path.basename(file).replace(/\.jsonl$/, "") }));
}

function parseSession(file, meta = {}) {
  const lines = [];
  try {
    for (const raw of fs.readFileSync(file, "utf8").split("\n")) {
      if (!raw.trim()) continue;
      try { lines.push(JSON.parse(raw)); } catch {}
    }
  } catch { return null; }
  let startedAt, model, cwd;
  try { startedAt = fs.statSync(file).mtime.toISOString(); } catch {}
  // thread id == parent dir name; project == great-grandparent
  const sessionId = meta.sessionId || path.basename(file).replace(/\.jsonl$/, "");
  return parseEvents(lines, { sessionId, sourcePath: file, cwd, model, startedAt });
}

module.exports = { discover, parseEvents, parseSession };
