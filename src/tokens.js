"use strict";
// Global token rollup + coverage honesty (Beacon /api/tokens + /api/tokens/coverage).
// Sums event.meta.usage across traces; coverage is DERIVED (which harnesses actually
// carry usage), never hardcoded — harnesses that don't report tokens say so.

function rollup(store, { harness } = {}) {
  const acc = {
    sessions: 0, tokenSessions: 0,
    totals: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0 },
    byModel: {}, byHarness: {}, _cov: {},
  };
  for (const e of store.entries(harness ? { harness } : {})) {
    acc.sessions++;
    acc._cov[e.harness] = acc._cov[e.harness] || false;
    let t; try { t = store.get(e.id); } catch { continue; }
    let has = false;
    for (const ev of t.events || []) {
      const u = ev.meta && ev.meta.usage;
      if (!u) continue;
      has = true; acc.tokenSessions++;
      acc.totals.input += u.input || 0; acc.totals.output += u.output || 0;
      acc.totals.cacheRead += u.cacheRead || 0; acc.totals.cacheWrite += u.cacheWrite || 0;
      acc.totals.reasoning += u.reasoning || 0;
      const mo = ev.meta.model || t.model || "unknown";
      const b = acc.byModel[mo] || (acc.byModel[mo] = { input: 0, output: 0, cacheRead: 0 });
      b.input += u.input || 0; b.output += u.output || 0; b.cacheRead += u.cacheRead || 0;
      const hb = acc.byHarness[e.harness] || (acc.byHarness[e.harness] = { input: 0, output: 0 });
      hb.input += u.input || 0; hb.output += u.output || 0;
    }
    if (has) acc._cov[e.harness] = true;
  }
  acc.coverage = Object.entries(acc._cov).map(([h, reportTokens]) => ({ harness: h, reportTokens }));
  delete acc._cov;
  return acc;
}
function coverage(store) { return rollup(store).coverage; }

module.exports = { rollup, coverage };
