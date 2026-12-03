"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { makeTrace, summarise, sortEvents, VALID_KINDS } = require("../src/model");

describe("model", () => {
  describe("makeTrace", () => {
    it("rejects bad kind", () => {
      assert.throws(
        () =>
          makeTrace({
            harness: "claude",
            sessionId: "s1",
            sourcePath: "/tmp/a",
            cwd: "/tmp",
            startedAt: "2024-01-01T00:00:00Z",
            endedAt: "2024-01-01T00:01:00Z",
            model: "sonnet",
            events: [{ kind: "bogus" }],
          }),
        /invalid kind/
      );
    });

    it("rejects missing required fields", () => {
      assert.throws(
        () => makeTrace({ harness: "claude" }),
        /missing required field/
      );
    });

    it("accepts valid trace", () => {
      const trace = makeTrace({
        harness: "claude",
        sessionId: "s1",
        sourcePath: "/tmp/a",
        cwd: "/tmp",
        startedAt: "2024-01-01T00:00:00Z",
        endedAt: "2024-01-01T00:01:00Z",
        model: "sonnet",
        events: [{ kind: "prompt", text: "hello", ts: 1 }],
      });
      assert.equal(trace.harness, "claude");
      assert.equal(trace.events.length, 1);
      assert.equal(trace.events[0].kind, "prompt");
    });
  });

  describe("summarise", () => {
    it("counts correctly", () => {
      const trace = makeTrace({
        harness: "claude",
        sessionId: "s1",
        sourcePath: "/tmp/a",
        cwd: "/tmp",
        startedAt: "2024-01-01T00:00:00Z",
        endedAt: "2024-01-01T00:01:00Z",
        model: "sonnet",
        events: [
          { kind: "prompt", text: "hi", ts: 1 },
          { kind: "response", text: "hello", ts: 2 },
          { kind: "tool", name: "bash", ts: 3 },
          { kind: "tool", name: "read", ts: 4 },
          { kind: "command", text: "ls -la", ts: 5 },
          { kind: "file", name: "src/index.js", ts: 6 },
          { kind: "approval", ok: true, ts: 7 },
          { kind: "meta", ts: 8 },
        ],
      });

      const summary = summarise(trace);
      assert.deepEqual(summary.counts, {
        prompt: 1,
        response: 1,
        tool: 2,
        command: 1,
        file: 1,
        approval: 1,
        meta: 1,
      });
      assert.deepEqual(summary.toolNames, ["bash", "read"]);
      assert.deepEqual(summary.commands, ["ls -la"]);
      assert.deepEqual(summary.files, ["src/index.js"]);
      assert.equal(summary.anyError, false);
    });

    it("detects errors via ok=false", () => {
      const trace = makeTrace({
        harness: "claude",
        sessionId: "s1",
        sourcePath: "/tmp/a",
        cwd: "/tmp",
        startedAt: "2024-01-01T00:00:00Z",
        endedAt: "2024-01-01T00:01:00Z",
        model: "sonnet",
        events: [
          { kind: "tool", name: "bash", ok: false, ts: 1 },
        ],
      });

      const summary = summarise(trace);
      assert.equal(summary.anyError, true);
    });
  });

  describe("ordering", () => {
    it("is stable by ts then seq", () => {
      const events = [
        { kind: "prompt", text: "a", ts: 10 },
        { kind: "response", text: "b", ts: 5 },
        { kind: "tool", name: "t1", ts: 10 },
        { kind: "command", text: "c", ts: 1 },
      ];

      const sorted = sortEvents(events);
      assert.equal(sorted[0].kind, "command");
      assert.equal(sorted[1].kind, "response");
      assert.equal(sorted[2].kind, "prompt");
      assert.equal(sorted[3].kind, "tool");
    });

    it("preserves original order for equal ts", () => {
      const events = [
        { kind: "prompt", name: "first", ts: 1 },
        { kind: "response", name: "second", ts: 1 },
        { kind: "tool", name: "third", ts: 1 },
      ];

      const sorted = sortEvents(events);
      assert.equal(sorted[0].kind, "prompt");
      assert.equal(sorted[1].kind, "response");
      assert.equal(sorted[2].kind, "tool");
    });
  });

  describe("VALID_KINDS", () => {
    it("exports all expected kinds", () => {
      assert.ok(Array.isArray(VALID_KINDS));
      assert.ok(VALID_KINDS.includes("prompt"));
      assert.ok(VALID_KINDS.includes("response"));
      assert.ok(VALID_KINDS.includes("tool"));
      assert.ok(VALID_KINDS.includes("command"));
      assert.ok(VALID_KINDS.includes("file"));
      assert.ok(VALID_KINDS.includes("approval"));
      assert.ok(VALID_KINDS.includes("meta"));
    });
  });
});
