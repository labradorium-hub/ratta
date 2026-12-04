"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { distillLlm, digest } = require("../src/distill-llm");
const traces = [
  { sessionId: "s1", startedAt: "2026-01-01T00:00:00.000Z", events: [
    { kind: "prompt", role: "user", text: "fix the flaky test", ts: 1 },
    { kind: "command", text: "npm test -- -t flaky", ts: 2 },
    { kind: "tool", name: "Bash", ok: false, text: "segfault", ts: 3 },
  ] },
];
test("distillLlm: graded cards, drops <0.4, dedups by title", async () => {
  let calls = 0;
  const chat = async () => { calls++; return JSON.stringify([
    { type: "error_fix", title: "Flaky test needs -t filter", body: "Run npm test -- -t <name> to isolate.", tags: ["test"], confidence: 0.85 },
    { type: "insight", title: "Noise", body: "a tool was used", tags: [], confidence: 0.2 },        // dropped
    { type: "command", title: "flaky test needs -t filter", body: "dup of first", tags: [], confidence: 0.9 }, // dup title
  ]); };
  const cards = await distillLlm(traces, { chat });
  assert.equal(calls, 1);
  assert.equal(cards.length, 1, "low-confidence + dup dropped");
  assert.equal(cards[0].method, "llm");
  assert.equal(cards[0].type, "error_fix");
  assert.deepEqual(cards[0].sources, ["s1"]);
  assert.equal(cards[0].id, "llm-card-0000");
});
test("distillLlm: unparseable / empty => no cards, no crash", async () => {
  assert.deepEqual(await distillLlm(traces, { chat: async () => "sure, nothing durable" }), []);
  assert.deepEqual(await distillLlm(traces, { chat: async () => "[]" }), []);
});
test("distillLlm: per-trace chat throw is skipped (fallback), other traces survive", async () => {
  const two = [traces[0], { sessionId: "s2", startedAt: "2026-01-02T00:00:00.000Z", events: [{ kind: "prompt", text: "x" }] }];
  let i = 0;
  const chat = async () => { i++; if (i === 1) throw new Error("boom"); return '[{"type":"insight","title":"Keep","body":"b","confidence":0.8}]'; };
  const cards = await distillLlm(two, { chat });
  assert.equal(cards.length, 1); assert.deepEqual(cards[0].sources, ["s2"]);
});
test("distillLlm: real chat + dead endpoint => [] (no crash)", async () => {
  const orig = global.fetch; global.fetch = async () => { throw new Error("ECONNREFUSED"); };
  try { assert.deepEqual(await distillLlm(traces, { baseUrl: "http://x/v1" }), []); } finally { global.fetch = orig; }
});
test("digest: includes goal/commands/failures, bounded", () => {
  const d = digest(traces[0]);
  assert.match(d, /GOAL: fix the flaky test/); assert.match(d, /npm test/); assert.match(d, /segfault/);
});
