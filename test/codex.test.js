"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");
const codex = require("../src/adapters/codex");
const FIX = path.join(__dirname, "fixtures", "codex");

test("codex: parseSession extracts prompt/response/tool with numeric ts + meta cwd/model", () => {
  const t = codex.parseSession(path.join(FIX, "rollout-sess-1.jsonl"));
  assert.equal(t.harness, "codex");
  assert.equal(t.sessionId, "rollout-sess-1");
  assert.equal(t.cwd, "/home/u/proj");
  assert.equal(t.model, "gpt-5-codex");
  const kinds = t.events.map((e) => e.kind);
  assert.ok(kinds.includes("prompt") && kinds.includes("response") && kinds.includes("tool"), kinds.join(","));
  t.events.forEach((e) => { assert.equal(typeof e.ts, "number"); assert.ok(Number.isFinite(e.ts) && e.ts > 0); });
  const u = t.events.find((e) => e.kind === "prompt");
  assert.match(u.text, /mcp server/);
});

test("codex: unknown-format file yields a valid (empty) trace, no throw", () => {
  const t = codex.parseSession(path.join(FIX, "weird.jsonl"));
  assert.ok(t && typeof t === "object");
  assert.equal(t.events.length, 0);
});

test("codex: parseEvents(lines, noMeta) does not throw (second arg defaults)", () => {
  const t = codex.parseEvents([{ role: "user", content: "hi" }]);
  assert.equal(t.events[0].kind, "prompt");
});
