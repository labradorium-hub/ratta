"use strict";
// OpenCode adapter. OpenCode keeps all sessions in ONE SQLite DB
// (~/.local/share/opencode/opencode.db): session -> message -> part, where
// message.data / part.data are JSON blobs. We read it with the Node stdlib
// `node:sqlite` (no npm deps) and map parts onto the canonical trace event model:
//   user text part      -> prompt
//   assistant text part -> response
//   reasoning part      -> response (name:"reasoning")
//   tool part (bash)    -> command ; other tools -> tool
//   patch part          -> file
//   step-finish part    -> meta token_usage
// If `node:sqlite` is unavailable or the DB is missing, discover() returns [] so
// `ingest all` degrades gracefully.

const fs = require("fs");
const os = require("os");
const path = require("path");
const { makeTrace } = require("../model");

function loadSqlite() {
  try { return require("node:sqlite").DatabaseSync; } catch { return null; }
}

function dbPath(roots) {
  if (process.env.RATTA_OPENCODE_DB && fs.existsSync(process.env.RATTA_OPENCODE_DB)) return process.env.RATTA_OPENCODE_DB;
  const dataHome = process.env.XDG_DATA_HOME || path.join(os.homedir(), ".local", "share");
  const cands = [];
  for (const r of (roots || [])) {
    if (r && r.endsWith(".db")) cands.push(r);
    else if (r) cands.push(path.join(r, "opencode.db"), path.join(r, ".local", "share", "opencode", "opencode.db"));
  }
  cands.push(path.join(dataHome, "opencode", "opencode.db"));
  for (const c of cands) if (c && fs.existsSync(c)) return c;
  return null;
}

function truncate(s, n) { s = String(s == null ? "" : s); return s.length > n ? s.slice(0, n) + "…" : s; }
function iso(ms) { return new Date(Number.isFinite(ms) ? ms : 0).toISOString(); }

// discover(roots) -> [{ sessionId, db, title, dir }] (one per session row)
function discover(roots) {
  const DatabaseSync = loadSqlite();
  const db = dbPath(Array.isArray(roots) ? roots : roots ? [roots] : null);
  if (!DatabaseSync || !db) return [];
  let handle;
  try { handle = new DatabaseSync(db, { readOnly: true }); } catch { return []; }
  try {
    const rows = handle.prepare("select id, directory, title, time_created from session order by time_created desc").all();
    return rows.map((r) => ({ sessionId: r.id, db, dir: r.directory, title: r.title }));
  } catch { return []; } finally { try { handle.close(); } catch {} }
}

// parse(dbPath, sessionId) -> canonical trace
function parse(db, sessionId) {
  const DatabaseSync = loadSqlite();
  if (!DatabaseSync || !fs.existsSync(db)) throw new Error(`opencode: cannot open ${db}`);
  const handle = new DatabaseSync(db, { readOnly: true });
  let sess;
  try {
    sess = handle.prepare("select * from session where id=?").get(sessionId);
    if (!sess) throw new Error("opencode: no such session " + sessionId);
    const msgs = handle.prepare("select id, data, time_created from message where session_id=? order by time_created asc").all(sessionId);
    const partStmt = handle.prepare("select data, time_created from part where message_id=? order by time_created asc, id asc");
    const events = [];
    let firstModel = null, minTs = Infinity, maxTs = -Infinity, lastFinish = null;
    for (const m of msgs) {
      let md; try { md = JSON.parse(m.data); } catch { md = {}; }
      if (!firstModel && md.model && md.model.modelID) firstModel = md.model.providerID ? md.model.providerID + "/" + md.model.modelID : md.model.modelID;
      const parts = partStmt.all(m.id);
      for (const p of parts) {
        let pd; try { pd = JSON.parse(p.data); } catch { continue; }
        const ts = Number(p.time_created) || Number(m.time_created) || 0;
        if (Number.isFinite(ts) && ts) { if (ts < minTs) minTs = ts; if (ts > maxTs) maxTs = ts; }
        const t = Number.isFinite(ts) && ts ? ts : (Number(m.time_created) || 0);
        if (pd.type === "text") {
          if (md.role === "user") events.push({ kind: "prompt", role: "user", text: pd.text || "", ts: t });
          else events.push({ kind: "response", role: "assistant", text: pd.text || "", ts: t });
        } else if (pd.type === "reasoning") {
          if (pd.text) events.push({ kind: "response", role: "assistant", name: "reasoning", text: pd.text, ts: t });
        } else if (pd.type === "tool") {
          const st = pd.state || {};
          const input = st.input || {};
          if (pd.tool === "bash") events.push({ kind: "command", name: "bash", text: String(input.command || ""), ok: st.status === "completed", ts: t });
          else events.push({ kind: "tool", name: pd.tool, text: truncate(JSON.stringify(input), 2000), ok: st.status === "completed", ts: t });
        } else if (pd.type === "patch") {
          const files = Array.isArray(pd.files) ? pd.files.map((f) => f && (f.relativePath || f.path || f.filename)).filter(Boolean).join(", ") : "";
          events.push({ kind: "file", name: "patch", text: truncate(files || "patch", 500), ts: t });
        } else if (pd.type === "step-finish") {
          lastFinish = pd;
          const tok = pd.tokens || {}; const cache = tok.cache || {};
          events.push({ kind: "meta", name: "token_usage", ts: t, meta: { usage: { input: tok.input || 0, output: tok.output || 0, reasoning: tok.reasoning || 0, cacheRead: cache.read || 0, cacheWrite: cache.write || 0, cost: pd.cost || 0 } } });
        }
      }
    }
    if (!Number.isFinite(minTs)) { minTs = Number(sess.time_created) || 0; maxTs = Number(sess.time_updated) || minTs; }
    // Ensure every event has a finite ms ts (makeTrace throws otherwise); stamp any that
    // lacked a timestamp with the session creation time.
    for (const e of events) if (!Number.isFinite(e.ts)) e.ts = Number(sess.time_created) || 0;

    let model = null;
    if (sess.model) { try { const o = JSON.parse(sess.model); model = o.modelID || o.id || String(sess.model); } catch { model = String(sess.model); } }
    model = model || firstModel || "unknown";

    return makeTrace({
      harness: "opencode", sessionId, sourcePath: db + "#" + sessionId, cwd: sess.directory || "",
      startedAt: iso(Number(sess.time_created) || minTs), endedAt: iso(Number(sess.time_updated) || maxTs),
      model, events,
    });
  } finally { try { handle.close(); } catch {} }
}

module.exports = { discover, parse, dbPath };
