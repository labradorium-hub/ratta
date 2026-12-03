"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");
const fs = require("fs");
const os = require("os");
const { parseEvents, discover, parse } = require("../src/adapters/claude");

describe("claude", () => {
  describe("parseEvents", () => {
    it("maps user string content to prompt event", () => {
      const jsonl = JSON.stringify({
        type: "user",
        message: { content: "hello world" },
        timestamp: "2024-01-01T00:00:00.000Z",
      });

      const trace = parseEvents(jsonl, {
        sessionId: "s1",
        cwd: "/tmp",
        sourcePath: "/tmp/s1.jsonl",
      });

      assert.equal(trace.events.length, 1);
      assert.equal(trace.events[0].kind, "prompt");
      assert.equal(trace.events[0].text, "hello world");
      assert.equal(trace.events[0].role, "user");
    });

    it("maps user array content with text blocks to prompt events", () => {
      const jsonl = JSON.stringify({
        type: "user",
        message: {
          content: [
            { type: "text", text: "first" },
            { type: "text", text: "second" },
          ],
        },
        timestamp: "2024-01-01T00:00:00.000Z",
      });

      const trace = parseEvents(jsonl, {
        sessionId: "s1",
        cwd: "/tmp",
        sourcePath: "/tmp/s1.jsonl",
      });

      assert.equal(trace.events.length, 2);
      assert.equal(trace.events[0].kind, "prompt");
      assert.equal(trace.events[0].text, "first");
      assert.equal(trace.events[1].kind, "prompt");
      assert.equal(trace.events[1].text, "second");
    });

    it("maps assistant text to response event", () => {
      const jsonl = JSON.stringify({
        type: "assistant",
        message: {
          model: "claude-sonnet-4-20250514",
          content: [{ type: "text", text: "I will help" }],
        },
        timestamp: "2024-01-01T00:00:01.000Z",
      });

      const trace = parseEvents(jsonl, {
        sessionId: "s1",
        cwd: "/tmp",
        sourcePath: "/tmp/s1.jsonl",
      });

      assert.equal(trace.events.length, 1);
      assert.equal(trace.events[0].kind, "response");
      assert.equal(trace.events[0].text, "I will help");
      assert.equal(trace.events[0].role, "assistant");
      assert.equal(trace.model, "claude-sonnet-4-20250514");
    });

    it("extracts tool_use blocks as tool events with name", () => {
      const jsonl = JSON.stringify({
        type: "assistant",
        message: {
          content: [
            { type: "tool_use", name: "bash", id: "toolu_abc", input: { command: "ls" } },
            { type: "tool_use", name: "read", id: "toolu_def", input: { path: "x" } },
          ],
        },
        timestamp: "2024-01-01T00:00:01.000Z",
      });

      const trace = parseEvents(jsonl, {
        sessionId: "s1",
        cwd: "/tmp",
        sourcePath: "/tmp/s1.jsonl",
      });

      assert.equal(trace.events.length, 2);
      assert.equal(trace.events[0].kind, "tool");
      assert.equal(trace.events[0].name, "bash");
      assert.equal(trace.events[1].kind, "tool");
      assert.equal(trace.events[1].name, "read");
    });

    it("sets ok=true on tool event when tool_result is not an error", () => {
      const lines = [
        JSON.stringify({
          type: "assistant",
          message: {
            content: [{ type: "tool_use", name: "bash", id: "toolu_1" }],
          },
          timestamp: "2024-01-01T00:00:01.000Z",
        }),
        JSON.stringify({
          type: "user",
          message: {
            content: [{ type: "tool_result", tool_use_id: "toolu_1", content: "done" }],
          },
          timestamp: "2024-01-01T00:00:02.000Z",
        }),
      ];

      const trace = parseEvents(lines.join("\n"), {
        sessionId: "s1",
        cwd: "/tmp",
        sourcePath: "/tmp/s1.jsonl",
      });

      const toolEv = trace.events.find((e) => e.kind === "tool");
      assert.equal(toolEv.ok, true);
    });

    it("sets ok=false on tool event when tool_result has is_error", () => {
      const lines = [
        JSON.stringify({
          type: "assistant",
          message: {
            content: [{ type: "tool_use", name: "bash", id: "toolu_1" }],
          },
          timestamp: "2024-01-01T00:00:01.000Z",
        }),
        JSON.stringify({
          type: "user",
          message: {
            content: [{ type: "tool_result", tool_use_id: "toolu_1", is_error: true, content: "fail" }],
          },
          timestamp: "2024-01-01T00:00:02.000Z",
        }),
      ];

      const trace = parseEvents(lines.join("\n"), {
        sessionId: "s1",
        cwd: "/tmp",
        sourcePath: "/tmp/s1.jsonl",
      });

      const toolEv = trace.events.find((e) => e.kind === "tool");
      assert.equal(toolEv.ok, false);
    });

    it("ignores unknown types", () => {
      const lines = [
        JSON.stringify({ type: "user", message: { content: "hi" }, timestamp: "2024-01-01T00:00:00.000Z" }),
        JSON.stringify({ type: "system", message: { content: "ignored" } }),
        JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: "yo" }] }, timestamp: "2024-01-01T00:00:01.000Z" }),
      ];

      const trace = parseEvents(lines.join("\n"), {
        sessionId: "s1",
        cwd: "/tmp",
        sourcePath: "/tmp/s1.jsonl",
      });

      assert.equal(trace.events.length, 2);
      assert.equal(trace.events[0].kind, "prompt");
      assert.equal(trace.events[1].kind, "response");
    });

    it("tolerates malformed lines", () => {
      const lines = [
        "not json",
        JSON.stringify({ type: "user", message: { content: "valid" }, timestamp: "2024-01-01T00:00:00.000Z" }),
        "{broken",
      ];

      const trace = parseEvents(lines.join("\n"), {
        sessionId: "s1",
        cwd: "/tmp",
        sourcePath: "/tmp/s1.jsonl",
      });

      assert.equal(trace.events.length, 1);
      assert.equal(trace.events[0].text, "valid");
    });

    it("sets harness to claude", () => {
      const jsonl = JSON.stringify({
        type: "user",
        message: { content: "hi" },
        timestamp: "2024-01-01T00:00:00.000Z",
      });

      const trace = parseEvents(jsonl, {
        sessionId: "s1",
        cwd: "/tmp",
        sourcePath: "/tmp/s1.jsonl",
      });

      assert.equal(trace.harness, "claude");
    });

    it("derives startedAt and endedAt from timestamps", () => {
      const lines = [
        JSON.stringify({ type: "user", message: { content: "a" }, timestamp: "2024-03-01T10:00:00.000Z" }),
        JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: "b" }] }, timestamp: "2024-03-01T10:05:00.000Z" }),
      ];

      const trace = parseEvents(lines.join("\n"), {
        sessionId: "s1",
        cwd: "/tmp",
        sourcePath: "/tmp/s1.jsonl",
      });

      assert.equal(trace.startedAt, "2024-03-01T10:00:00.000Z");
      assert.equal(trace.endedAt, "2024-03-01T10:05:00.000Z");
    });
  });

  describe("discover", () => {
    it("returns empty array when projects dir does not exist", () => {
      const results = discover("/nonexistent/path");
      assert.deepEqual(results, []);
    });

    it("finds jsonl files and skips non-jsonl", () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "claude-test-"));
      const projectDir = path.join(tmpDir, ".claude", "projects", "-tmp");
      fs.mkdirSync(projectDir, { recursive: true });

      fs.writeFileSync(path.join(projectDir, "aaa.jsonl"), "");
      fs.writeFileSync(path.join(projectDir, "bbb.jsonl"), "");
      fs.writeFileSync(path.join(projectDir, "notes.txt"), "");

      const results = discover(tmpDir);
      assert.equal(results.length, 2);
      assert.ok(results.some((r) => r.sessionId === "aaa"));
      assert.ok(results.some((r) => r.sessionId === "bbb"));

      fs.rmSync(tmpDir, { recursive: true, force: true });
    });

    it("derives cwd from slug with leading dash", () => {
      const slug = "-Users-alice-project";
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "claude-test-"));
      const projectDir = path.join(tmpDir, ".claude", "projects", slug);
      fs.mkdirSync(projectDir, { recursive: true });

      const filePath = path.join(projectDir, "abc-123.jsonl");
      fs.writeFileSync(filePath, "");

      const results = discover(tmpDir);
      assert.equal(results.length, 1);
      assert.equal(results[0].cwd, "/Users/alice/project");
      assert.equal(results[0].sessionId, "abc-123");
      assert.equal(results[0].file, filePath);

      fs.rmSync(tmpDir, { recursive: true, force: true });
    });

    it("derives cwd from slug with nested path", () => {
      const slug = "-home-dev-my-app";
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "claude-test-"));
      const projectDir = path.join(tmpDir, ".claude", "projects", slug);
      fs.mkdirSync(projectDir, { recursive: true });

      const filePath = path.join(projectDir, "uuid.jsonl");
      fs.writeFileSync(filePath, "");

      const results = discover(tmpDir);
      assert.equal(results[0].cwd, "/home/dev/my/app");

      fs.rmSync(tmpDir, { recursive: true, force: true });
    });

    it("scans multiple project slugs", () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "claude-test-"));
      const dir1 = path.join(tmpDir, ".claude", "projects", "-a");
      const dir2 = path.join(tmpDir, ".claude", "projects", "-b");
      fs.mkdirSync(dir1, { recursive: true });
      fs.mkdirSync(dir2, { recursive: true });

      fs.writeFileSync(path.join(dir1, "x.jsonl"), "");
      fs.writeFileSync(path.join(dir2, "y.jsonl"), "");

      const results = discover(tmpDir);
      assert.equal(results.length, 2);

      fs.rmSync(tmpDir, { recursive: true, force: true });
    });
  });

  describe("parse", () => {
    it("reads a file and returns a Trace with derived cwd and sessionId", () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "claude-test-"));
      const slug = "-Users-bob-code";
      const projectDir = path.join(tmpDir, ".claude", "projects", slug);
      fs.mkdirSync(projectDir, { recursive: true });

      const jsonl = [
        JSON.stringify({ type: "user", message: { content: "hello" }, timestamp: "2024-01-01T00:00:00.000Z" }),
        JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: "hi" }] }, timestamp: "2024-01-01T00:00:01.000Z" }),
      ].join("\n");

      const filePath = path.join(projectDir, "session-uuid.jsonl");
      fs.writeFileSync(filePath, jsonl);

      const trace = parse(filePath);
      assert.equal(trace.harness, "claude");
      assert.equal(trace.sessionId, "session-uuid");
      assert.equal(trace.cwd, "/Users/bob/code");
      assert.equal(trace.sourcePath, filePath);
      assert.equal(trace.events.length, 2);

      fs.rmSync(tmpDir, { recursive: true, force: true });
    });
  });
});
