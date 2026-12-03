"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const cursor = require("../src/adapters/cursor");
const FIX = path.join(__dirname, "fixtures", "cursor");

test("cursor: discover finds agent-transcript jsonl under projects/", () => {
  const found = cursor.discover([FIX]);
  assert.equal(found.length, 1);
  assert.match(found[0].file, /agent-transcripts.*\.jsonl$/);
});

test("cursor: real-schema transcript -> prompt + response + tool, numeric ts from <timestamp>", () => {
  const f = cursor.discover([FIX])[0].file;
  const t = cursor.parseSession(f);
  assert.equal(t.harness, "cursor");
  const kinds = t.events.map((e) => e.kind);
  assert.ok(kinds.includes("prompt") && kinds.includes("response") && kinds.includes("tool"), kinds.join(","));
  assert.equal(t.events[0].kind, "prompt");
  assert.match(t.events[0].text, /LLM Council/);
  // ts derived from embedded <timestamp> => real epoch, finite, ordered
  t.events.forEach((e) => { assert.equal(typeof e.ts, "number"); assert.ok(Number.isFinite(e.ts) && e.ts > 0); });
  assert.deepEqual(t.events.map((e) => e.ts), [...t.events.map((e) => e.ts)].sort((a, b) => a - b));
  assert.equal(Date.parse("2026-12-03T12:09:00Z"), t.events[0].ts); // timestamp parsed to the minute
});

test("cursor: missing file -> parseSession null; unknown shape -> valid (empty) trace", () => {
  assert.equal(cursor.parseSession(path.join(FIX, "nope.jsonl")), null);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cur-"));
  const d = path.join(tmp, "p", "agent-transcripts", "id1"); fs.mkdirSync(d, { recursive: true });
  const f = path.join(d, "id1.jsonl"); fs.writeFileSync(f, "not json\n{\"foo\":1}\n");
  const t = cursor.parseSession(f);
  assert.equal(t.harness, "cursor");
  assert.equal(t.events.length, 0);
  fs.rmSync(tmp, { recursive: true, force: true });
});

test("cursor: parseEvents(lines, noMeta) does not throw", () => {
  const t = cursor.parseEvents([{ role: "user", message: { content: [{ type: "text", text: "hi" }] } }]);
  assert.equal(t.harness, "cursor");
  assert.equal(t.events[0].kind, "prompt");
});
