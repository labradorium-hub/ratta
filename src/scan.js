"use strict";
// Cross-session security scan (Beacon `beacon scan` / /api/findings analog): run the
// shared security rules over every session's events and return findings sorted by
// severity then recency, each linked to its session for drill-down.

const security = require("./security");

function findings(store, { harness, minSeverity = "low", limit = 200 } = {}) {
  const min = security.rank(minSeverity);
  const rows = [];
  for (const e of store.entries(harness ? { harness } : {})) {
    let t; try { t = store.get(e.id); } catch { continue; }
    for (const f of security.scanTrace(t)) {
      if (security.rank(f.severity) < min) continue;
      rows.push({ sessionId: t.sessionId, harness: t.harness, num: f.num, kind: f.kind, rule: f.rule, severity: f.severity, text: f.text, startedAt: t.startedAt });
    }
  }
  rows.sort((a, b) => (security.rank(b.severity) - security.rank(a.severity)) || String(b.startedAt).localeCompare(String(a.startedAt)));
  return rows.slice(0, limit);
}

module.exports = { findings };
