"use strict";
// Incremental re-distill state (~/.ratta/distill-state.json): a content hash per
// distilled session, so `distill --llm` processes only NEW/changed traces instead of
// re-billing the whole corpus to the engine every time. Zero deps.

const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");

function rattaHome() { return process.env.RATTA_HOME || path.join(os.homedir(), ".ratta"); }
function file() { return path.join(rattaHome(), "distill-state.json"); }

function read() { try { const s = JSON.parse(fs.readFileSync(file(), "utf8")); return { bySession: {}, ...s }; } catch { return { bySession: {} }; } }
function write(s) { fs.mkdirSync(rattaHome(), { recursive: true }); const tmp = file() + ".tmp"; fs.writeFileSync(tmp, JSON.stringify(s, null, 2)); fs.renameSync(tmp, file()); }

function hash(trace) {
  const ev = (trace && trace.events) || [];
  let last = 0; for (const e of ev) if (Number.isFinite(e.ts) && e.ts > last) last = e.ts;
  const s = [trace.sessionId, ev.length, trace.startedAt, trace.endedAt, last, (ev.find((e) => e.kind === "prompt") || {}).text || ""].join("|");
  return crypto.createHash("sha1").update(s).digest("hex").slice(0, 16);
}

function isNew(state, trace) { return state.bySession[trace.sessionId] !== hash(trace); }
function mark(state, trace) { state.bySession[trace.sessionId] = hash(trace); return state; }

module.exports = { read, write, hash, isNew, mark, file };
