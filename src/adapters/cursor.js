'use strict';
// Cursor adapter. EXPERIMENTAL: Cursor is a VS Code fork; chats have historically
// lived in `workspaceStorage/<hash>/state.vscdb` (SQLite, table ItemTable). There
// was no real Cursor capture to validate the exact key/schema, so this is best-effort
// and TOLERANT: it scans chat-ish keys, extracts text, and SKIPS cleanly when the
// layout is unrecognized or node:sqlite is unavailable. Validate on a real machine.

const fs = require("fs");
const path = require("path");
const { makeTrace } = require("../model");
const { standardPaths } = require("./_paths");

let DatabaseSync = null;
try { ({ DatabaseSync } = require("node:sqlite")); } catch { DatabaseSync = null; }

const CHAT_KEY = /chat|composer|prompt|conversation|interactive|aicode|session/i;

function asText(v) {
  if (v == null) return "";
  if (Buffer.isBuffer(v)) return v.toString("utf8");
  if (typeof v === "object" && v.toString) { try { return Buffer.from(v).toString("utf8"); } catch { return String(v); } }
  return String(v);
}

function collectStrings(obj, out, depth = 0) {
  if (obj == null || depth > 8) return;
  if (typeof obj === "string") { if (obj.trim()) out.push(obj.trim()); return; }
  if (Array.isArray(obj)) { for (const x of obj) collectStrings(x, out, depth + 1); return; }
  if (typeof obj === "object") for (const k of Object.keys(obj)) collectStrings(obj[k], out, depth + 1);
}

// Turn one (key,value) DB row into 0..n {role,content} messages, tolerant.
function rowToMessages(key, value) {
  const raw = asText(value);
  let parsed; try { parsed = JSON.parse(raw); } catch { parsed = null; }
  if (parsed) {
    // array of message-like objects?
    const arr = Array.isArray(parsed) ? parsed : (Array.isArray(parsed.messages) ? parsed.messages : null);
    if (arr) {
      const msgs = [];
      for (const m of arr) {
        if (m && typeof m === "object") {
          const parts = []; collectStrings(m.content != null ? m.content : (m.text != null ? m.text : m), parts);
          const content = parts.join("\n").trim();
          if (content) msgs.push({ role: (m.role || m.author || "").toLowerCase() === "user" ? "user" : "assistant", content, key, ts: m.ts || m.timestamp });
        }
      }
      if (msgs.length) return msgs;
    }
    const parts = []; collectStrings(parsed, parts);
    const text = parts.join("\n").trim();
    if (text) return [{ role: "assistant", content: text, key }];
  }
  if (raw.trim()) return [{ role: "assistant", content: raw.trim().slice(0, 20000), key }];
  return [];
}

/**
 * @param {Array<{role,content,ts?}>} messages
 * @param {{sessionId?,sourcePath?,cwd?,model?,startedAt?}} meta
 */
function parseEvents(messages, meta = {}) {
  const base = Number.isFinite(Date.parse(meta.startedAt || "")) ? Date.parse(meta.startedAt) : Date.now();
  const events = (messages || []).map((m, i) => {
    const role = (m.role || "").toLowerCase() === "user" ? "user" : "assistant";
    const text = String(m.content || "");
    if (!text.trim()) return null;
    let ts = base + i * 1000;
    if (typeof m.ts === "number" && Number.isFinite(m.ts)) ts = m.ts;
    else if (typeof m.ts === "string") { const p = Date.parse(m.ts); if (Number.isFinite(p)) ts = p; }
    return { kind: role === "user" ? "prompt" : "response", role, text, ts, meta: { key: m.key } };
  }).filter(Boolean);
  const times = events.map((e) => e.ts).filter(Number.isFinite);
  const start = times.length ? Math.min(...times) : base;
  const end = times.length ? Math.max(...times) : base;
  return makeTrace({
    harness: "cursor", sessionId: meta.sessionId || "unknown", sourcePath: meta.sourcePath || "cursor",
    cwd: meta.cwd || "unknown", startedAt: new Date(start).toISOString(), endedAt: new Date(end).toISOString(),
    model: meta.model || "unknown", events,
  });
}

function readVscdb(dbPath) {
  if (!DatabaseSync) return null; // sqlite unavailable -> skip gracefully
  let db; try { db = new DatabaseSync(dbPath, { readOnly: true }); } catch { return null; }
  try {
    const t = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='ItemTable'").get();
    if (!t) return []; // not a state.vscdb
    const rows = db.prepare("SELECT key, value FROM ItemTable").all();
    const msgs = [];
    for (const r of rows) { if (r && CHAT_KEY.test(String(r.key))) msgs.push(...rowToMessages(r.key, r.value)); }
    return msgs;
  } catch { return null; }
  finally { try { db.close(); } catch {} }
}

function discover(roots) {
  if (!DatabaseSync) return [];
  if (roots == null) roots = standardPaths("cursor");
  if (!Array.isArray(roots)) roots = [roots];
  const out = [];
  for (const r of roots) {
    let base = r;
    if (!/(workspaceStorage|User)$/.test(r)) base = r; // accept the ws dir directly
    let names; try { names = fs.readdirSync(base); } catch { continue; }
    for (const n of names) {
      const db = path.join(base, n, "state.vscdb");
      try { if (fs.statSync(db).isFile()) out.push({ db, sessionId: n }); } catch {}
    }
  }
  return out;
}

function parseSession(dbPath, meta = {}) {
  const msgs = readVscdb(dbPath);
  if (msgs == null) return null; // skip (no sqlite / unreadable)
  return parseEvents(msgs, { sessionId: meta.sessionId || path.basename(path.dirname(dbPath)), sourcePath: dbPath, ...meta });
}

module.exports = { discover, parseEvents, parseSession, rowToMessages, hasSqlite: !!DatabaseSync };
