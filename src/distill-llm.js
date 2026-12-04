"use strict";
// LLM-backed distillation: send each trace's compact digest to a local model and
// ask for durable, HIGH-VALUE lessons only (Beacon's rubric idea, run against your
// own engine). Every card is tagged method:"llm" with provenance + a graded
// confidence; low-value output (< 0.4) is discarded. If the engine is down or a
// trace yields unparseable JSON, that trace is skipped — the caller keeps the
// heuristic cards, so distill never fails because a model was unavailable.

const llm = require("./llm");

const VALID = ["error_fix", "workflow", "convention", "command", "file_hotspot", "insight"];

const SYSTEM =
  "You extract reusable, high-value engineering lessons from AI coding-agent session transcripts. " +
  "Return ONLY a JSON array (no prose, no explanation). Each element is an object: " +
  '{"type":"error_fix"|"workflow"|"convention"|"command"|"file_hotspot"|"insight",' +
  '"title":string,"body":string,"tags":string[],"confidence":number 0..1}. ' +
  "Prefer concrete fixes, gotchas and repeatable procedures that generalize beyond this one session. " +
  'REJECT low-value noise such as "a tool was used", "an error occurred", or restating the goal. ' +
  "Make each body specific and actionable. If there is nothing durable, return [].";

function digest(trace) {
  const ev = (trace && trace.events) || [];
  const cmds = [], tools = [], files = [], fails = [], prompts = [];
  for (const e of ev) {
    if (e.kind === "command" && e.text) cmds.push(String(e.text).slice(0, 140));
    else if (e.kind === "tool" && e.name) tools.push(e.name + (e.ok === false ? " FAILED" : ""));
    else if (e.kind === "file" && e.name) files.push(e.name);
    else if (e.kind === "prompt" && e.text) prompts.push(String(e.text).replace(/\s+/g, " ").slice(0, 220));
    if (e.ok === false && e.text) fails.push(String(e.text).replace(/\s+/g, " ").slice(0, 160));
  }
  return (
    "GOAL: " + (prompts.slice(0, 2).join(" | ") || "(none)") + "\n" +
    "COMMANDS:\n" + cmds.slice(0, 40).join("\n") + "\n" +
    "TOOLS: " + Array.from(new Set(tools)).slice(0, 40).join(", ") + "\n" +
    "FILES: " + Array.from(new Set(files)).slice(0, 30).join(", ") + "\n" +
    "FAILURES:\n" + fails.slice(0, 10).join("\n")
  ).slice(0, 6000);
}

function normCard(c, trace) {
  if (!c || !c.title || !c.body) return null;
  let conf = Number.isFinite(c.confidence) ? Math.max(0, Math.min(1, c.confidence)) : 0.7;
  conf = Math.round(conf * 100) / 100;
  if (conf < 0.4) return null; // drop low-value
  return {
    id: "",
    type: VALID.includes(c.type) ? c.type : "insight",
    title: String(c.title).replace(/\s+/g, " ").slice(0, 140),
    body: String(c.body).replace(/\r/g, "").slice(0, 900),
    tags: (Array.isArray(c.tags) ? c.tags : []).map((t) => String(t)).slice(0, 8),
    sources: [trace.sessionId],
    confidence: conf,
    method: "llm",
    createdAt: trace.startedAt || new Date().toISOString(),
  };
}

/**
 * @param traces Array of reconstructed traces.
 * @param opts { baseUrl, model, apiKey, chat?, limit?, logger? }  (chat is injectable for tests)
 * @returns Promise<KnowledgeCard[]>  (method:"llm")
 */
async function distillLlm(traces, opts = {}) {
  const { baseUrl, model = "auto", apiKey, chat = llm.chat, logger } = opts;
  const limit = Number.isFinite(opts.limit) ? opts.limit : 25;
  const list = (Array.isArray(traces) ? traces : []).filter((t) => t && t.sessionId).slice(0, limit);

  // Resolve a concrete model once (fails fast if the endpoint is down -> no cards).
  let resolvedModel = model;
  if (chat === llm.chat) {
    try { resolvedModel = await llm.resolveModel(baseUrl, model); }
    catch (e) { if (logger) logger("distill-llm: " + e.message); return []; }
  }

  const out = [];
  const seen = new Set();
  for (const t of list) {
    let text;
    try { text = await chat({ baseUrl, model: resolvedModel, apiKey, system: SYSTEM, user: digest(t), logger }); }
    catch (e) { if (logger) logger("distill-llm skipped " + t.sessionId + ": " + (e && e.message)); continue; }
    const arr = llm.extractJson(text);
    if (!Array.isArray(arr)) continue;
    for (const raw of arr) {
      const card = normCard(raw, t);
      if (!card) continue;
      const key = card.title.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(card);
    }
  }
  out.sort((a, b) => b.confidence - a.confidence || a.title.localeCompare(b.title));
  out.forEach((c, i) => { c.id = "llm-card-" + String(i).padStart(4, "0"); });
  return out;
}

module.exports = { distillLlm, digest, normCard, SYSTEM, VALID };
