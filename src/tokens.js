"use strict";
// Global token rollup + coverage honesty (Beacon /api/tokens + coverage) — INDEX-ONLY
// via the per-trace `agg`. Coverage is DERIVED from which traces actually carried usage.

function rollup(store, { harness } = {}) {
  const acc = {
    sessions: 0, tokenSessions: 0,
    totals: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0 },
    byModel: {}, byHarness: {}, _cov: {},
  };
  for (const e of store.entries(harness ? { harness } : {})) {
    acc.sessions++;
    if (!(e.harness in acc._cov)) acc._cov[e.harness] = false;
    const a = e.agg || {};
    if (!a.hasUsage) continue;
    acc.tokenSessions++;
    acc._cov[e.harness] = true;
    const tt = a.tokenTotals || {};
    acc.totals.input += tt.input || 0; acc.totals.output += tt.output || 0;
    acc.totals.cacheRead += tt.cacheRead || 0; acc.totals.cacheWrite += tt.cacheWrite || 0;
    acc.totals.reasoning += tt.reasoning || 0;
    const mo = e.model || "unknown";
    const b = acc.byModel[mo] || (acc.byModel[mo] = { input: 0, output: 0, cacheRead: 0 });
    b.input += tt.input || 0; b.output += tt.output || 0; b.cacheRead += tt.cacheRead || 0;
    const hb = acc.byHarness[e.harness] || (acc.byHarness[e.harness] = { input: 0, output: 0 });
    hb.input += tt.input || 0; hb.output += tt.output || 0;
  }
  acc.coverage = Object.entries(acc._cov).map(([h, reportTokens]) => ({ harness: h, reportTokens }));
  delete acc._cov;
  return acc;
}
function coverage(store) { return rollup(store).coverage; }

module.exports = { rollup, coverage };
