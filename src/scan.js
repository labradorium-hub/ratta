"use strict";
// Cross-session security scan (Beacon `scan` / /api/findings analog) — INDEX-ONLY via
// the per-trace `agg.security`. Returns findings sorted by severity then recency.

const security = require("./security");

function findings(store, { harness, minSeverity = "low", limit = 200 } = {}) {
  const min = security.rank(minSeverity);
  const rows = [];
  for (const e of store.entries(harness ? { harness } : {})) {
    const sec = (e.agg && e.agg.security) || [];
    for (const f of sec) {
      if (security.rank(f.severity) < min) continue;
      rows.push({ sessionId: e.id, harness: e.harness, num: f.num, kind: f.kind, rule: f.rule, severity: f.severity, category: f.category, owasp: f.owasp, text: f.text, startedAt: e.startedAt });
    }
  }
  rows.sort((a, b) => (security.rank(b.severity) - security.rank(a.severity)) || String(b.startedAt).localeCompare(String(a.startedAt)));
  return rows.slice(0, limit);
}

module.exports = { findings };
