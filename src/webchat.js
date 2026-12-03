'use strict';
// Web-chat capture normalizer. Cloud chat apps (claude.ai, ChatGPT) have no local
// transcript, so an MV3 browser extension (extension/) reads the conversation from
// the page and posts messages here (or to the hub /ingest) in this canonical shape.
// Pure function => unit-testable; the extension is thin glue around it.

const { makeTrace } = require("./model");

const HARNESS = { claude: "claude-web", chatgpt: "chatgpt-web" };

function flatten(content) {
  if (content == null) return "";
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content.map((b) => (typeof b === "string" ? b : (b && (b.text || b.content)) || "")).join("").trim();
  }
  if (typeof content === "object") return String(content.text || content.content || "");
  return String(content);
}

function toTs(m, i, base) {
  // numeric epoch-ms; accept number, ISO string, else derive from base + i (finite).
  if (typeof m.ts === "number" && Number.isFinite(m.ts)) return m.ts;
  if (typeof m.ts === "string") {
    const p = Date.parse(m.ts);
    if (Number.isFinite(p)) return p;
    const n = Number(m.ts);
    if (Number.isFinite(n)) return n;
  }
  return base + i * 1000;
}

/**
 * @param {Array<{role,content|text,ts?,model?}>} messages
 * @param {{site?:'claude'|'chatgpt', sessionId:string, sourcePath?, cwd?, url?, startedAt?, endedAt?, model?}} meta
 * @returns {object} Trace
 */
function normalizeMessages(messages, meta = {}) {
  const site = meta.site && HARNESS[meta.site] ? meta.site : "claude";
  const harness = HARNESS[site];
  const base = Number.isFinite(Date.parse(meta.startedAt || "")) ? Date.parse(meta.startedAt) : Date.now();
  const list = Array.isArray(messages) ? messages : [];

  const events = list.map((m, i) => {
    const role = m.role === "user" ? "user" : "assistant";
    return {
      kind: role === "user" ? "prompt" : "response",
      role,
      text: flatten(m.content != null ? m.content : m.text),
      ts: toTs(m, i, base),
      meta: { site, url: meta.url || undefined, model: m.model || meta.model || undefined },
    };
  });

  const times = events.map((e) => e.ts).filter((t) => Number.isFinite(t));
  const start = times.length ? Math.min(...times) : base;
  const end = times.length ? Math.max(...times) : base;

  return makeTrace({
    harness,
    sessionId: meta.sessionId || "unknown",
    sourcePath: meta.sourcePath || `web:${site}`,
    cwd: meta.cwd || "unknown",
    startedAt: new Date(Number.isFinite(Date.parse(meta.startedAt || "")) ? Date.parse(meta.startedAt) : start).toISOString(),
    endedAt: new Date(Number.isFinite(Date.parse(meta.endedAt || "")) ? Date.parse(meta.endedAt) : end).toISOString(),
    model: meta.model || (list[0] && list[0].model) || "unknown",
    events,
  });
}

module.exports = { normalizeMessages, HARNESS };
