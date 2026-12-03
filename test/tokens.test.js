"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const codex = require("../src/adapters/codex");
const dash = require("../src/dashboard");

test("codex: token_usage_record becomes a token_usage meta event", () => {
  const t = codex.parseEvents([
    { type: "event_msg", timestamp: "2026-01-05T10:00:00.000Z", payload: { type: "user_message", message: "hi" } },
    { type: "event_msg", timestamp: "2026-01-05T10:00:01.000Z", payload: { type: "token_usage_record", usage: { input_tokens: 9069, output_tokens: 20, cached_input_tokens: 500, cache_write_input_tokens: 0, reasoning_output_tokens: 14, total_tokens: 9089 } } },
  ]);
  const tok = t.events.find((e) => e.kind === "meta" && e.name === "token_usage");
  assert.ok(tok, "expected a token_usage event");
  assert.equal(tok.meta.usage.input, 9069);
  assert.equal(tok.meta.usage.cacheRead, 500);
  assert.equal(tok.meta.usage.reasoning, 14);
  assert.equal(tok.meta.usage.total, 9089);
});

test("dashboard.lenses: aggregates token_usage across events, per model", () => {
  const fakeStore = { get: () => ({
    sessionId: "x", harness: "claude", cwd: "/x", model: "claude-opus-5",
    startedAt: "2026-01-01T00:00:00.000Z", endedAt: "2026-01-01T00:00:01.000Z",
    events: [
      { kind: "meta", name: "token_usage", ts: 1, meta: { usage: { input: 100, output: 5, cacheRead: 900, cacheWrite: 0, reasoning: 2 }, model: "claude-opus-5" } },
      { kind: "meta", name: "token_usage", ts: 2, meta: { usage: { input: 10, output: 1, cacheRead: 0, cacheWrite: 0 }, model: "claude-opus-5" } },
    ],
  }) };
  const L = dash.lenses(fakeStore, "x");
  assert.equal(L.tokens.present, true);
  assert.equal(L.tokens.input, 110);
  assert.equal(L.tokens.output, 6);
  assert.equal(L.tokens.cacheRead, 900);
  assert.ok(L.tokens.total >= 1016);
  assert.equal(L.tokens.byModel["claude-opus-5"].input, 110);
});

test("dashboard.lenses: no usage -> tokens.present false", () => {
  const fakeStore = { get: () => ({ sessionId: "y", harness: "notes", cwd: "/y", model: null, startedAt: "2026-01-01T00:00:00.000Z", endedAt: "2026-01-01T00:00:00.000Z", events: [{ kind: "prompt", role: "user", text: "x", ts: 1 }] }) };
  assert.equal(dash.lenses(fakeStore, "y").tokens.present, false);
});
