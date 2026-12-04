"use strict";
// Per-trace aggregates computed ONCE at ingest and stored in the index, so the
// dashboard's global rollups (summary, tokens, findings, recent) read the in-memory
// index instead of re-reading/unzipping every trace file on each request.
// This mirrors how agent-beacon keeps an indexed runtime log for fast aggregation.

const security = require("./security");
const MCP_RE = /^mcp__([^_]+)__(.+)$/;

function traceAggregates(trace) {
  const ev = (trace && trace.events) || [];
  const a = {
    eventCount: ev.length, firstPrompt: "", kinds: {},
    failedTools: 0, deniedApprovals: 0,
    toolCounts: {}, cmdCounts: {}, fileCounts: {}, mcpCounts: {},
    tokenTotals: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0 },
    hasUsage: false, security: [],
  };
  for (let i = 0; i < ev.length; i++) {
    const e = ev[i];
    const k = e.kind || "other";
    a.kinds[k] = (a.kinds[k] || 0) + 1;
    const hay = (e.text || "") + " " + (e.name || "");
    if (a.security.length < 40) for (const r of security.RULES) if (r.re.test(hay)) a.security.push({ rule: r.rule, severity: r.sev, category: r.category, owasp: r.owasp, num: i + 1, kind: e.kind, text: String(e.text || "").slice(0, 120) });
    if (k === "prompt" && !a.firstPrompt) a.firstPrompt = String(e.text || "").slice(0, 160);
    if ((k === "tool" || k === "command") && e.name) {
      const m = MCP_RE.exec(e.name);
      if (m) { const key = m[1] + " · " + m[2]; a.mcpCounts[key] = (a.mcpCounts[key] || 0) + 1; }
      else if (k === "command") a.cmdCounts[e.name] = (a.cmdCounts[e.name] || 0) + 1;
      else a.toolCounts[e.name] = (a.toolCounts[e.name] || 0) + 1;
    }
    if (k === "file" && e.name) a.fileCounts[e.name] = (a.fileCounts[e.name] || 0) + 1;
    if (k === "file" && e.meta && e.meta.file) a.fileCounts[e.meta.file] = (a.fileCounts[e.meta.file] || 0) + 1;
    if (k === "tool" && e.ok === false) a.failedTools++;
    if (k === "approval" && e.ok === false) a.deniedApprovals++;
    const u = e.meta && e.meta.usage;
    if (u) {
      a.hasUsage = true;
      a.tokenTotals.input += u.input || 0; a.tokenTotals.output += u.output || 0;
      a.tokenTotals.cacheRead += u.cacheRead || 0; a.tokenTotals.cacheWrite += u.cacheWrite || 0;
      a.tokenTotals.reasoning += u.reasoning || 0;
    }
  }
  return a;
}

module.exports = { traceAggregates, MCP_RE };
