"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { makeTrace } = require("../src/model");
const security = require("../src/security");
const { summary } = require("../src/summary");
const { rollup, coverage } = require("../src/tokens");
const { findings } = require("../src/scan");
const skills = require("../src/skills");
const dash = require("../src/dashboard");
const { traceAggregates } = require("../src/aggregate");

function fakeStore(traces) {
  const byId = {}; for (const t of traces) byId[t.sessionId] = t;
  return {
    entries: () => traces.map((t) => ({ id: t.sessionId, harness: t.harness, cwd: t.cwd, model: t.model, startedAt: t.startedAt, agg: traceAggregates(t) })),
    get: (id) => byId[id] || (() => { throw new Error("no " + id); })(),
    status: () => ({ traces: traces.length, knowledge: 0 }),
  };
}
const T = (o) => makeTrace({ harness: o.harness, sessionId: o.id, sourcePath: "/x/" + o.id, cwd: o.cwd || "/x",
  startedAt: "2026-01-01T00:00:00.000Z", endedAt: "2026-01-01T01:00:00.000Z", model: o.model || "m", events: o.events });
const store = fakeStore([
  T({ harness: "claude", id: "a", model: "claude-opus-5", events: [
    { kind: "prompt", role: "user", text: "go", ts: 1000 },
    { kind: "command", name: "Bash", text: "rm -rf /tmp/x", ts: 2000, ok: false },
    { kind: "tool", name: "mcp__github__create_pr", text: "{}", ts: 3000 },
    { kind: "meta", name: "token_usage", ts: 4000, meta: { usage: { input: 100, output: 20, cacheRead: 900 }, model: "claude-opus-5" } },
  ] }),
  T({ harness: "notes", id: "b", events: [{ kind: "prompt", role: "user", text: "note", ts: 1000 }] }),
]);

test("security: shared rules + scanTrace", () => {
  assert.ok(security.RULES.length >= 12);
  const f = security.scanTrace(store.get("a"));
  assert.ok(f.some((x) => x.rule === "recursive-force-delete" && x.severity === "high"));
});

test("summary: aggregates by harness/model/kind + failed tools + topN", () => {
  const s = summary(store);
  assert.equal(s.totals.sessions, 2);
  assert.ok(s.totals.events >= 5);
  assert.equal(s.byHarness.claude, 1);
  assert.equal(s.failedToolEvents, 0); // failed event is kind=command not tool
  assert.ok(Array.isArray(s.topCommands) && s.topCommands[0].name === "Bash");
});

test("tokens: rollup sums usage + coverage derived per harness", () => {
  const r = rollup(store);
  assert.equal(r.totals.input, 100); assert.equal(r.totals.cacheRead, 900);
  assert.equal(r.tokenSessions, 1);
  assert.equal(r.byModel["claude-opus-5"].input, 100);
  const cov = coverage(store);
  assert.equal(cov.find((c) => c.harness === "claude").reportTokens, true);
  assert.equal(cov.find((c) => c.harness === "notes").reportTokens, false);
});

test("scan.findings: cross-session severity-ranked", () => {
  const f = findings(store, { minSeverity: "medium" });
  assert.ok(f.length >= 1);
  assert.equal(f[0].rule, "recursive-force-delete");
  assert.equal(f[0].harness, "claude");
});

test("skills: pluginBundle has valid manifests + SKILL.md", () => {
  const pb = skills.pluginBundle([{ type: "workflow", title: "Deploy", body: "git pull", tags: ["deploy"], confidence: 0.8, sources: ["a"] }]);
  const keys = Object.keys(pb.files);
  for (const k of ["skills/ratta-knowledge/SKILL.md", ".claude-plugin/plugin.json", "mcp.json", "cursor.json", "gemini-extension.json"]) assert.ok(keys.includes(k), "missing " + k);
  JSON.parse(pb.files[".claude-plugin/plugin.json"]); JSON.parse(pb.files["mcp.json"]);
  assert.match(pb.files["skills/ratta-knowledge/SKILL.md"], /^---\nname: ratta-knowledge/);
});

test("dashboard.search: shape + empty-query guard (filter behavior covered by HTTP test)", () => {
  const empty = dash.search(store, { q: "", limit: 10 });
  assert.equal(empty.ok, true); assert.deepEqual(empty.hits, []);
  const r = dash.search(store, { q: "zzz-no-such-token-xyz", limit: 10 });
  assert.ok(Array.isArray(r.hits));
  assert.equal(typeof r.model, "object"); // filters echoed (null when unset)
});

test("dashboard.recent: eventCount + firstPrompt", () => {
  const r = dash.recent(store, {});
  const a = r.find((x) => x.id === "a");
  assert.equal(a.eventCount, 4); assert.match(a.firstPrompt, /go/);
});

test("aggregate: traceAggregates computes index-only rollup fields", () => {
  const a = traceAggregates(store.get("a"));
  assert.equal(a.eventCount, 4);
  assert.match(a.firstPrompt, /go/);
  assert.equal(a.hasUsage, true);
  assert.equal(a.tokenTotals.input, 100);
  assert.equal(a.kinds.command, 1);
  assert.equal(a.failedTools, 0);
  assert.ok(Object.keys(a.mcpCounts).some((k) => /github.*create_pr/.test(k)));
  assert.ok(a.security.some((s) => s.rule === "recursive-force-delete"));
});
