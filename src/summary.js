"use strict";
// Aggregate summary across sessions (Beacon /api/summary parity). Walks index entries,
// reconstructs each trace via store.get (guarded), and rolls up counts + top-N.

function topN(obj, n) {
  return Object.entries(obj).map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count).slice(0, n);
}

function summary(store, { harness, since, until } = {}) {
  const o = {
    totals: { sessions: 0, events: 0 },
    byHarness: {}, byModel: {}, byKind: {},
    failedToolEvents: 0, deniedApprovals: 0,
    _tools: {}, _commands: {}, _files: {},
    firstEvent: null, lastEvent: null,
  };
  for (const e of store.entries(harness ? { harness } : {})) {
    if (since && String(e.startedAt) < String(since)) continue;
    if (until && String(e.startedAt) > String(until)) continue;
    let t; try { t = store.get(e.id); } catch { continue; }
    o.totals.sessions++;
    o.byHarness[e.harness] = (o.byHarness[e.harness] || 0) + 1;
    if (t.model) o.byModel[t.model] = (o.byModel[t.model] || 0) + 1;
    if (t.startedAt && (!o.firstEvent || t.startedAt < o.firstEvent)) o.firstEvent = t.startedAt;
    if (t.endedAt && (!o.lastEvent || t.endedAt > o.lastEvent)) o.lastEvent = t.endedAt;
    for (const ev of t.events || []) {
      o.totals.events++;
      const k = ev.kind || "other";
      o.byKind[k] = (o.byKind[k] || 0) + 1;
      if (k === "tool" && ev.name) o._tools[ev.name] = (o._tools[ev.name] || 0) + 1;
      if (k === "command" && ev.name) o._commands[ev.name] = (o._commands[ev.name] || 0) + 1;
      if (k === "file" && ev.name) o._files[ev.name] = (o._files[ev.name] || 0) + 1;
      if (k === "tool" && ev.ok === false) o.failedToolEvents++;
      if (k === "approval" && ev.ok === false) o.deniedApprovals++;
    }
  }
  o.topTools = topN(o._tools, 10); delete o._tools;
  o.topCommands = topN(o._commands, 10); delete o._commands;
  o.topFiles = topN(o._files, 10); delete o._files;
  return o;
}

module.exports = { summary, topN };
