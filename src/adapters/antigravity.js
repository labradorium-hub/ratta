'use strict';
// Antigravity adapter. Antigravity is a VS Code (Gemini) fork; its agent
// sessions are NOT stored as a chat transcript but as a per-session "brain"
// directory under:
//   ~/.gemini/antigravity/brain/<sessionId>/
// containing at least:
//   task.md                    (the user task / checklist — the "ask")
//   task.md.metadata.json      ({ artifactType:"ARTIFACT_TYPE_TASK", summary, updatedAt, version })
//   implementation_plan.md     (the agent's plan / output)
//   implementation_plan.md.metadata.json ({ artifactType:"ARTIFACT_TYPE_IMPLEMENTATION_PLAN", summary, updatedAt })
// plus optional artifacts (.png/.pdf/.img) and `.resolved` placeholder-expanded
// duplicates (skipped — redundant with the .md source).
//
// We map each session into a canonical Trace (harness 'antigravity'):
//   task.md              -> prompt event   (role user,   meta { artifact:'task', summary })
//   implementation_plan  -> response event (role assistant, meta { artifact:'implementation_plan', summary })
//   each artifact file    -> file event     (meta { artifact:true })
// Timestamps come from the metadata `updatedAt` (nanosecond ISO trimmed to ms).

const fs = require("fs");
const path = require("path");
const { makeTrace } = require("../model");

function isBrainDir(dir) {
  try {
    return fs.statSync(dir).isDirectory() &&
      (fs.existsSync(path.join(dir, "task.md")) || fs.existsSync(path.join(dir, "implementation_plan.md")));
  } catch {
    return false;
  }
}

function dirExists(d) {
  try { return fs.statSync(d).isDirectory(); } catch { return false; }
}

// Does this dir directly contain one or more session (brain) subdirs?
function hasSessions(dir) {
  let names;
  try { names = fs.readdirSync(dir); } catch { return false; }
  return names.some((n) => isBrainDir(path.join(dir, n)));
}

// Given a candidate root (a home dir, or the brain dir itself), return the
// brain dir path to scan.
function resolveBrainRoot(root) {
  const cands = [
    root.endsWith("brain") ? root : null,
    path.join(root, "brain"),
    path.join(root, ".gemini", "antigravity", "brain"),
  ].filter(Boolean);
  for (const c of cands) {
    if (dirExists(c) && hasSessions(c)) return c;
  }
  // root itself may be a sessions collection (staged tree handed in directly)
  if (dirExists(root) && hasSessions(root)) return root;
  return null;
}

/**
 * Discover Antigravity sessions under one or more roots.
 * @param {string[]} roots - home dirs or brain dirs
 * @returns {Array<{dir, sessionId, sourcePath}>}
 */
function discover(roots) {
  if (!Array.isArray(roots)) roots = [roots];
  const out = [];
  for (const root of roots) {
    const brain = resolveBrainRoot(root);
    if (!brain) continue;
    let names;
    try { names = fs.readdirSync(brain); } catch { continue; }
    for (const name of names) {
      const dir = path.join(brain, name);
      if (isBrainDir(dir)) out.push({ dir, sessionId: name, sourcePath: dir });
    }
  }
  out.sort((a, b) => (a.sessionId < b.sessionId ? -1 : 1));
  return out;
}

// "2026-02-09T13:10:28.301670100Z" -> epoch ms (trim nanos to ms). null if unparseable.
function parseMetaTime(iso) {
  if (typeof iso !== "string") return null;
  const ms = iso.replace(/(\.\d{3})\d+Z$/, "$1Z").replace(/(\.\d{3})\d+$/, "$1");
  const t = Date.parse(ms.endsWith("Z") ? ms : ms + "Z");
  return Number.isFinite(t) ? t : null;
}

function readJSONSafe(file) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return {}; }
}

/**
 * Build a canonical Trace from already-read session file contents. Pure — no
 * fs — so it is unit-testable with fixtures.
 * @param {{sessionId,cwd?,sourcePath?,taskText?,planText?,taskMeta?,planMeta?,artifacts?:string[]}} input
 * @returns {object} Trace
 */
function parseFiles(input) {
  const { sessionId, cwd = "unknown", sourcePath = "unknown" } = input;
  const events = [];

  const taskText = (input.taskText || "").trim();
  const planText = (input.planText || "").trim();
  const taskMeta = input.taskMeta || {};
  const planMeta = input.planMeta || {};

  const taskTime = parseMetaTime(taskMeta.updatedAt) || 0;
  const planTime = parseMetaTime(planMeta.updatedAt) || 0;

  const firstHeading = (md) => ((/^#\s+(.+)$/m.exec(md) || [])[1] || "").trim();

  if (taskText) {
    events.push({ kind: "prompt", role: "user", text: taskText, ts: taskTime,
      meta: { artifact: "task", summary: taskMeta.summary || null, heading: firstHeading(taskText) } });
  }
  if (planText) {
    events.push({ kind: "response", role: "assistant", text: planText, ts: planTime,
      meta: { artifact: "implementation_plan", summary: planMeta.summary || null, heading: firstHeading(planText) } });
  }
  for (const a of input.artifacts || []) {
    events.push({ kind: "file", name: a, ts: 0, meta: { artifact: true } });
  }

  const times = [taskTime, planTime].filter((t) => t != null && t !== 0);
  const startedAt = times.length ? new Date(Math.min(...times)).toISOString() : "1970-01-01T00:00:00.000Z";
  const endedAt = times.length ? new Date(Math.max(...times)).toISOString() : "1970-01-01T00:00:00.000Z";
  const model = taskMeta.model || planMeta.model || "unknown";

  return makeTrace({
    harness: "antigravity",
    sessionId: sessionId || "unknown",
    sourcePath,
    cwd: cwd || "unknown",
    startedAt,
    endedAt,
    model,
    events,
  });
}

/**
 * Parse raw events/text into a Trace. Thin wrapper around parseFiles for
 * contract compatibility with other adapters.
 * @param {string|object} rawEvents - JSON text or input object
 * @param {{sessionId?: string, cwd?: string, sourcePath?: string}} [meta]
 * @returns {object} Trace
 */
function parseEvents(rawEvents, meta = {}) {
  if (typeof rawEvents === "string") {
    // Treat as task text for simplicity
    return parseFiles({ ...meta, taskText: rawEvents });
  }
  return parseFiles({ ...meta, ...rawEvents });
}

const MD = new Set(["task.md", "implementation_plan.md"]);

/**
 * Read one brain session directory into a Trace.
 * @param {string} dir
 * @param {{sessionId?: string}} [opts]
 * @returns {object} Trace
 */
function parseSession(dir, opts = {}) {
  const sessionId = opts.sessionId || path.basename(dir);
  let names = [];
  try { names = fs.readdirSync(dir); } catch { names = []; }

  const taskText = fs.existsSync(path.join(dir, "task.md")) ? safeRead(path.join(dir, "task.md")) : "";
  const planText = fs.existsSync(path.join(dir, "implementation_plan.md")) ? safeRead(path.join(dir, "implementation_plan.md")) : "";
  const taskMeta = readJSONSafe(path.join(dir, "task.md.metadata.json"));
  const planMeta = readJSONSafe(path.join(dir, "implementation_plan.md.metadata.json"));

  // artifacts = anything that's not a .md source, not a metadata.json, not a .resolved*
  const artifacts = names.filter((n) => {
    if (MD.has(n)) return false;
    if (n.endsWith(".metadata.json")) return false;
    if (n.endsWith(".resolved") || /\.resolved\.\d+$/.test(n)) return false;
    return true;
  });

  return parseFiles({ sessionId, sourcePath: dir, cwd: "unknown", taskText, planText, taskMeta, planMeta, artifacts });
}

function safeRead(f) {
  try { return fs.readFileSync(f, "utf8"); } catch { return ""; }
}

// alias so both require styles work in tests
function parseFile(dir) { return parseSession(dir); }

module.exports = { discover, parseEvents, parseFiles, parseSession, parseFile, parseMetaTime, resolveBrainRoot };
