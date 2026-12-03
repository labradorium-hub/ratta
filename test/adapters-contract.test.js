"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");
const { makeTrace } = require("../src/model");

const ADAPTER_NAMES = ["claude", "dsh", "antigravity", "notes", "codex", "cursor"];
const REQUIRED_EXPORTS = ["discover", "parseSession", "parseEvents"];

test("adapters-contract: every adapter exports discover, parseSession, parseEvents as functions", () => {
  for (const name of ADAPTER_NAMES) {
    const mod = require(path.join("..", "src", "adapters", name));
    for (const fn of REQUIRED_EXPORTS) {
      assert.equal(
        typeof mod[fn],
        "function",
        `adapter "${name}" must export ${fn} as a function, got ${typeof mod[fn]}`
      );
    }
  }
});

test("adapters-contract: makeTrace throws on event with ts:null", () => {
  assert.throws(
    () =>
      makeTrace({
        harness: "test",
        sessionId: "s1",
        sourcePath: "/tmp/s1",
        cwd: "/tmp",
        startedAt: "2024-01-01T00:00:00.000Z",
        endedAt: "2024-01-01T01:00:00.000Z",
        model: "test",
        events: [{ kind: "prompt", role: "user", text: "hi", ts: null }],
      }),
    /ts/
  );
});

test("adapters-contract: makeTrace throws on event with ts:undefined", () => {
  assert.throws(
    () =>
      makeTrace({
        harness: "test",
        sessionId: "s1",
        sourcePath: "/tmp/s1",
        cwd: "/tmp",
        startedAt: "2024-01-01T00:00:00.000Z",
        endedAt: "2024-01-01T01:00:00.000Z",
        model: "test",
        events: [{ kind: "prompt", role: "user", text: "hi", ts: undefined }],
      }),
    /ts/
  );
});

test("adapters-contract: makeTrace throws on event missing ts entirely", () => {
  assert.throws(
    () =>
      makeTrace({
        harness: "test",
        sessionId: "s1",
        sourcePath: "/tmp/s1",
        cwd: "/tmp",
        startedAt: "2024-01-01T00:00:00.000Z",
        endedAt: "2024-01-01T01:00:00.000Z",
        model: "test",
        events: [{ kind: "prompt", role: "user", text: "hi" }],
      }),
    /ts/
  );
});

test("adapters-contract: makeTrace accepts event with numeric ts", () => {
  const trace = makeTrace({
    harness: "test",
    sessionId: "s1",
    sourcePath: "/tmp/s1",
    cwd: "/tmp",
    startedAt: "2024-01-01T00:00:00.000Z",
    endedAt: "2024-01-01T01:00:00.000Z",
    model: "test",
    events: [{ kind: "prompt", role: "user", text: "hi", ts: 1704067200000 }],
  });
  assert.equal(trace.events[0].ts, 1704067200000);
});
