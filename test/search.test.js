"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { search } = require("../src/search");

describe("search", () => {
  it("returns both trace and knowledge hits for 'git push', trace ranked higher", () => {
    const traces = [
      {
        harness: "dsh",
        sessionId: "sess-1",
        sourcePath: "/home/user/.dsh/sessions/proj/session-sess-1/session.v3.jsonl.zstd",
        cwd: "/home/user/proj",
        startedAt: "2024-01-01T00:00:00Z",
        endedAt: "2024-01-01T00:01:00Z",
        model: "claude-sonnet-4",
        events: [{ kind: "command", text: "git push", ts: 1 }],
      },
    ];

    const knowledge = [
      {
        id: "k1",
        title: "VCS basics",
        body: "Version control systems",
        tags: ["git"],
      },
    ];

    const hits = search("git push", { traces, knowledge });

    assert.equal(hits.length, 2);
    assert.equal(hits[0].type, "trace");
    assert.equal(hits[0].score, 2);
    assert.equal(hits[1].type, "knowledge");
    assert.equal(hits[1].score, 1);
  });

  it("returns empty array for query with no matches", () => {
    const traces = [
      {
        harness: "dsh",
        sessionId: "sess-1",
        sourcePath: "/x",
        cwd: "/y",
        startedAt: "2024-01-01T00:00:00Z",
        endedAt: "2024-01-01T00:01:00Z",
        model: "gpt-4",
        events: [{ kind: "command", text: "npm test", ts: 1 }],
      },
    ];

    const knowledge = [
      {
        id: "k1",
        title: "VCS basics",
        body: "Version control systems",
        tags: ["git"],
      },
    ];

    const hits = search("nonexistent", { traces, knowledge });

    assert.equal(hits.length, 0);
  });

  it("provenance fields are populated correctly", () => {
    const traces = [
      {
        harness: "claude",
        sessionId: "abc-123",
        sourcePath: "/home/user/.claude/projects/-tmp/abc-123.jsonl",
        cwd: "/tmp",
        startedAt: "2024-01-01T00:00:00Z",
        endedAt: "2024-01-01T00:01:00Z",
        model: "sonnet",
        events: [{ kind: "tool", name: "bash", text: "run git status", ts: 1 }],
      },
    ];

    const hits = search("bash git", { traces, knowledge: [] });

    assert.equal(hits.length, 1);
    assert.equal(hits[0].provenance.sessionId, "abc-123");
    assert.equal(hits[0].provenance.harness, "claude");
    assert.equal(hits[0].provenance.cwd, "/tmp");
  });

  it("empty query returns empty results", () => {
    const traces = [
      {
        harness: "dsh",
        sessionId: "s1",
        sourcePath: "/x",
        cwd: "/y",
        startedAt: "2024-01-01T00:00:00Z",
        endedAt: "2024-01-01T00:01:00Z",
        model: "gpt-4",
        events: [{ kind: "command", text: "ls", ts: 1 }],
      },
    ];

    const hits = search("", { traces, knowledge: [] });
    assert.equal(hits.length, 0);
  });
});
