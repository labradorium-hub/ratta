"use strict";
// Ingest ledger (~/.ratta/ingest-state.json): a fingerprint (mtime+size) per SOURCE
// file, so `ingest all` SKIPS re-parsing unchanged sources on every run instead of
// re-reading + re-compressing the whole corpus each time. --refresh forces a full
// re-parse. Zero deps. Mirrors the distill-state idea, applied to capture.

const fs = require("fs");
const os = require("os");
const path = require("path");

function rattaHome() { return process.env.RATTA_HOME || path.join(os.homedir(), ".ratta"); }
function file() { return path.join(rattaHome(), "ingest-state.json"); }

function read() { try { const s = JSON.parse(fs.readFileSync(file(), "utf8")); return { bySource: {}, ...s }; } catch { return { bySource: {} }; } }
function write(s) { fs.mkdirSync(rattaHome(), { recursive: true }); const tmp = file() + ".tmp"; fs.writeFileSync(tmp, JSON.stringify(s, null, 2)); fs.renameSync(tmp, file()); }

// Fingerprint a source path by mtime+size (cheap stat, no content read). null if
// unstatable (then never skipped).
function fp(srcPath) {
  if (!srcPath) return null;
  try { const st = fs.statSync(srcPath); return st.mtimeMs + ":" + st.size; } catch { return null; }
}
function shouldSkip(state, srcPath) {
  const cur = fp(srcPath);
  if (!cur) return false;
  const rec = state.bySource[srcPath];
  return !!(rec && rec.fp === cur);
}
function mark(state, srcPath) {
  const cur = fp(srcPath);
  if (cur) state.bySource[srcPath] = { fp: cur, at: new Date().toISOString() };
  return state;
}

module.exports = { read, write, fp, shouldSkip, mark, file };
