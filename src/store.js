"use strict";

const fs = require("fs");
const path = require("path");
const os = require("os");
const { makeTrace, summarise } = require("./model");
const { traceAggregates } = require("./aggregate");

function rattaHome() {
  return process.env.RATTA_HOME || path.join(os.homedir(), ".ratta");
}

// Best-effort git branch for a cwd (cheap file read, no subprocess). Handles both
// a real .git dir and a worktree/submodule `.git` FILE pointing elsewhere.
function readBranch(cwd) {
  if (!cwd) return null;
  try {
    let git = path.join(cwd, ".git");
    const st = fs.statSync(git);
    if (st.isFile()) {
      const m = /^gitdir:\s*(.+)$/im.exec(fs.readFileSync(git, "utf8"));
      if (!m) return null;
      git = path.resolve(cwd, m[1].trim());
    }
    const head = fs.readFileSync(path.join(git, "HEAD"), "utf8");
    const ref = /^ref:\s*refs\/heads\/(.+)$/m.exec(head);
    if (ref) return ref[1].trim().slice(0, 80);
    return head.trim().slice(0, 12) || null; // detached: short sha
  } catch { return null; }
}

function tracesDir() {
  return path.join(rattaHome(), "traces");
}

function knowledgeDir() {
  return path.join(rattaHome(), "knowledge");
}

function indexPath() {
  return path.join(rattaHome(), "index.json");
}

function ensureDirs() {
  fs.mkdirSync(tracesDir(), { recursive: true });
}

function readIndex() {
  try {
    const raw = fs.readFileSync(indexPath(), "utf8");
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

function writeIndexAtomic(index) {
  ensureDirs();
  const tmp = indexPath() + ".tmp." + process.pid + "." + Date.now();
  fs.writeFileSync(tmp, JSON.stringify(index, null, 2), "utf8");
  fs.renameSync(tmp, indexPath());
}

function traceFilePath(harness, sessionId) {
  return path.join(tracesDir(), `${harness}-${sessionId}.jsonl`);
}

/**
 * Ingest a trace into the store. Writes JSONL file atomically and updates index.
 * Idempotent: re-ingesting the same (harness, sessionId) replaces the file and index entry.
 * @param {object} trace - A valid Trace object (from makeTrace or compatible)
 */
// Write ONE trace's JSONL file + set its index entry in the given (in-memory) index.
// Does NOT touch the index file — callers own that (single write per batch).
function ingestOne(index, trace) {
  if (!trace || !trace.harness || !trace.sessionId) {
    throw new Error("ingest: trace must have harness and sessionId");
  }
  ensureDirs();

  const finalPath = traceFilePath(trace.harness, trace.sessionId);
  const tmpPath = finalPath + ".tmp." + process.pid + "." + Date.now() + "." + Math.random().toString(36).slice(2, 6);

  const header = {
    harness: trace.harness, sessionId: trace.sessionId, sourcePath: trace.sourcePath,
    cwd: trace.cwd, startedAt: trace.startedAt, endedAt: trace.endedAt, model: trace.model,
  };
  const lines = [JSON.stringify(header)];
  const events = Array.isArray(trace.events) ? trace.events : [];
  for (const ev of events) lines.push(JSON.stringify(ev));
  fs.writeFileSync(tmpPath, lines.join("\n") + "\n", "utf8");
  fs.renameSync(tmpPath, finalPath);

  const summary = summarise(trace);
  let searchText = "";
  {
    const parts = [trace.harness || "", trace.model || "", trace.cwd || "", trace.sessionId || ""];
    for (const ev of events) { if (ev.text) parts.push(ev.text); if (ev.name) parts.push(ev.name); }
    searchText = parts.join(" ").replace(/\s+/g, " ").slice(0, 6000);
  }

  const entry = {
    harness: trace.harness, cwd: trace.cwd, startedAt: trace.startedAt, path: finalPath,
    sourcePath: trace.sourcePath || null, model: trace.model || null, branch: readBranch(trace.cwd),
    searchText, summary, agg: traceAggregates(trace), ingestedAt: new Date().toISOString(),
  };
  index[trace.sessionId] = entry;
  return entry;
}

// Single-trace ingest (unchanged external behaviour): load index, mutate one, write once.
function ingest(trace) {
  const index = readIndex();
  ingestOne(index, trace);
  writeIndexAtomic(index);
}

// Batch ingest: load index ONCE, write ONCE. Turns O(n²) full-corpus ingest into O(n).
function ingestMany(traces) {
  const list = Array.isArray(traces) ? traces : [];
  if (!list.length) return 0;
  const index = readIndex();
  for (const t of list) ingestOne(index, t);
  writeIndexAtomic(index);
  return list.length;
}

/**
 * List index entries, optionally filtered by harness and limited.
 * @param {{harness?: string, limit?: number}} opts
 * @returns {Array} index entries
 */
function list(opts = {}) {
  const index = readIndex();
  let entries = Object.values(index);

  if (opts.harness) {
    entries = entries.filter((e) => e.harness === opts.harness);
  }

  if (opts.limit != null && opts.limit >= 0) {
    entries = entries.slice(0, opts.limit);
  }

  return entries;
}

/**
 * Retrieve a full Trace by sessionId, reconstructed from the JSONL file.
 * @param {string} sessionId
 * @returns {object} Trace
 */
function get(sessionId) {
  const index = readIndex();
  const entry = index[sessionId];
  if (!entry) {
    throw new Error(`get: no trace found for sessionId "${sessionId}"`);
  }

  const raw = fs.readFileSync(entry.path, "utf8");
  const lines = raw.split("\n").filter((l) => l.trim() !== "");

  if (lines.length === 0) {
    throw new Error(`get: empty file for sessionId "${sessionId}"`);
  }

  const header = JSON.parse(lines[0]);
  const events = [];
  for (let i = 1; i < lines.length; i++) {
    events.push(JSON.parse(lines[i]));
  }

  return makeTrace({
    harness: header.harness,
    sessionId: header.sessionId,
    sourcePath: header.sourcePath,
    cwd: header.cwd,
    startedAt: header.startedAt,
    endedAt: header.endedAt,
    model: header.model,
    events,
  });
}

/**
 * Return store status: trace count, knowledge count, last ingest timestamp.
 * @returns {{traces: number, knowledge: number, lastIngest: string|null}}
 */
function status() {
  const index = readIndex();
  const entries = Object.values(index);

  let knowledge = 0;
  try {
    knowledge = fs.readdirSync(knowledgeDir()).length;
  } catch {
    knowledge = 0;
  }

  let lastIngest = null;
  for (const entry of entries) {
    if (entry.ingestedAt && (!lastIngest || entry.ingestedAt > lastIngest)) {
      lastIngest = entry.ingestedAt;
    }
  }

  return {
    traces: entries.length,
    knowledge,
    lastIngest,
  };
}

/**
 * Lightweight, index-backed pseudo-traces for fast search/recall — built from
 * the stored `searchText` blob WITHOUT reading every trace file. Each is a
 * search-compatible object (search() only reads events[].text/name + the
 * header fields), so the corpus can grow to thousands without slowing recall.
 * @param {{harness?: string}} opts
 * @returns {Array<{harness,sessionId,cwd,sourcePath,model,startedAt,events:Array}>}
 */
function searchableTraces(opts = {}) {
  const index = readIndex();
  const out = [];
  for (const id of Object.keys(index)) {
    const e = index[id];
    if (opts.harness && e.harness !== opts.harness) continue;
    out.push({
      harness: e.harness,
      sessionId: id,
      cwd: e.cwd,
      sourcePath: e.sourcePath || e.path,
      model: e.model || null,
      startedAt: e.startedAt,
      events: [{ kind: "meta", text: e.searchText || "" }],
    });
  }
  return out;
}

/**
 * Index entries WITH their sessionId key, newest-first. Used by the read-only
 * dashboard (recent list + per-harness counts). Does not read trace bodies.
 * @param {{harness?: string, limit?: number}} opts
 * @returns {Array<{id: string, harness: string, cwd: string, model?: string|null,
 *   startedAt?: string, ingestedAt?: string, summary?: string, sourcePath?: string, path: string}>}
 */
function entries(opts = {}) {
  const index = readIndex();
  let rows = Object.entries(index).map(([id, e]) => ({ id, ...e }));
  rows.sort((a, b) =>
    String(b.ingestedAt || b.startedAt || "").localeCompare(String(a.ingestedAt || a.startedAt || ""))
  );
  if (opts.harness) rows = rows.filter((r) => r.harness === opts.harness);
  if (opts.limit != null && opts.limit >= 0) rows = rows.slice(0, opts.limit);
  return rows;
}

module.exports = { ingest, ingestMany, list, get, status, searchableTraces, entries };
