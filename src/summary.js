"use strict";
// Aggregate summary across sessions (Beacon /api/summary parity) — INDEX-ONLY: reads
// the per-trace `agg` stored at ingest, never re-reads trace files, so it stays fast
// as the corpus grows.

function topN(obj, n) {
  return Object.entries(obj).map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count).slice(0, n);
}
function merge(dst, src) { if (src) for (const k in src) dst[k] = (dst[k] || 0) + src[k]; }

function summary(store, { harness, since, until } = {}) {
  const o = {
    totals: { sessions: 0, events: 0 },
    byHarness: {}, byModel: {}, byKind: {},
    failedToolEvents: 0, deniedApprovals: 0,
    _tools: {}, _commands: {}, _files: {},
    firstEvent: null, lastEvent: null,
  };
  for (const e of store.entries(harness ? { harness } : {})) {
    const st = String(e.startedAt || "");
    if (since && st && st < String(since)) continue;
    if (until && st && st > String(until)) continue;
    const a = e.agg || {};
    o.totals.sessions++;
    o.byHarness[e.harness] = (o.byHarness[e.harness] || 0) + 1;
    if (e.model) o.byModel[e.model] = (o.byModel[e.model] || 0) + 1;
    if (st) { if (!o.firstEvent || st < o.firstEvent) o.firstEvent = st; if (!o.lastEvent || st > o.lastEvent) o.lastEvent = st; }
    o.totals.events += a.eventCount || 0;
    merge(o.byKind, a.kinds);
    o.failedToolEvents += a.failedTools || 0;
    o.deniedApprovals += a.deniedApprovals || 0;
    merge(o._tools, a.toolCounts); merge(o._commands, a.cmdCounts); merge(o._files, a.fileCounts);
  }
  o.topTools = topN(o._tools, 10); delete o._tools;
  o.topCommands = topN(o._commands, 10); delete o._commands;
  o.topFiles = topN(o._files, 10); delete o._files;
  return o;
}

module.exports = { summary, topN };
