"use strict";

const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const os = require("os");
const { makeTrace } = require("../src/model");
const store = require("../src/store");

describe("store", () => {
  let tmpDir;
  let prevRattaHome;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ratta-test-"));
    prevRattaHome = process.env.RATTA_HOME;
    process.env.RATTA_HOME = tmpDir;
  });

  afterEach(() => {
    if (prevRattaHome === undefined) {
      delete process.env.RATTA_HOME;
    } else {
      process.env.RATTA_HOME = prevRattaHome;
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  function sampleTrace(overrides = {}) {
    return makeTrace({
      harness: "dsh",
      sessionId: "sess-001",
      sourcePath: "/home/user/.dsh/sessions/proj/session-sess-001/session.v3.jsonl.zstd",
      cwd: "/home/user/proj",
      startedAt: "2024-06-01T10:00:00Z",
      endedAt: "2024-06-01T10:05:00Z",
      model: "claude-sonnet-4",
      events: [
        { kind: "prompt", text: "list files", ts: 1 },
        { kind: "tool", name: "bash", ok: true, ts: 2 },
        { kind: "response", text: "Found 2 files", ts: 3 },
      ],
      ...overrides,
    });
  }

  it("ingest same trace twice produces exactly one file and one index entry", () => {
    const trace = sampleTrace();

    store.ingest(trace);
    store.ingest(trace);

    // Check traces directory has exactly one file
    const tracesDir = path.join(tmpDir, "traces");
    const files = fs.readdirSync(tracesDir);
    assert.equal(files.length, 1);
    assert.equal(files[0], "dsh-sess-001.jsonl");

    // Check index has exactly one entry
    const index = JSON.parse(fs.readFileSync(path.join(tmpDir, "index.json"), "utf8"));
    const keys = Object.keys(index);
    assert.equal(keys.length, 1);
    assert.equal(keys[0], "sess-001");
  });

  it("list returns correct count", () => {
    const trace1 = sampleTrace({ sessionId: "sess-A" });
    const trace2 = makeTrace({
      harness: "dsh",
      sessionId: "sess-B",
      sourcePath: "/x",
      cwd: "/y",
      startedAt: "2024-06-01T11:00:00Z",
      endedAt: "2024-06-01T11:01:00Z",
      model: "gpt-4",
      events: [{ kind: "prompt", text: "hello", ts: 1 }],
    });

    store.ingest(trace1);
    store.ingest(trace2);

    const all = store.list();
    assert.equal(all.length, 2);

    const filtered = store.list({ harness: "dsh" });
    assert.equal(filtered.length, 2);

    const limited = store.list({ limit: 1 });
    assert.equal(limited.length, 1);

    const noMatch = store.list({ harness: "claude" });
    assert.equal(noMatch.length, 0);
  });

  it("get reconstructs trace from file", () => {
    const trace = sampleTrace();
    store.ingest(trace);

    const retrieved = store.get("sess-001");

    assert.equal(retrieved.harness, "dsh");
    assert.equal(retrieved.sessionId, "sess-001");
    assert.equal(retrieved.sourcePath, trace.sourcePath);
    assert.equal(retrieved.cwd, trace.cwd);
    assert.equal(retrieved.startedAt, trace.startedAt);
    assert.equal(retrieved.endedAt, trace.endedAt);
    assert.equal(retrieved.model, trace.model);
    assert.equal(retrieved.events.length, 3);
    assert.equal(retrieved.events[0].kind, "prompt");
    assert.equal(retrieved.events[0].text, "list files");
    assert.equal(retrieved.events[1].kind, "tool");
    assert.equal(retrieved.events[1].name, "bash");
    assert.equal(retrieved.events[1].ok, true);
    assert.equal(retrieved.events[2].kind, "response");
    assert.equal(retrieved.events[2].text, "Found 2 files");
  });

  it("get throws for unknown sessionId", () => {
    assert.throws(() => store.get("nonexistent"), /no trace found/);
  });

  it("status reports correctly", () => {
    const trace1 = sampleTrace({ sessionId: "sess-X" });
    const trace2 = makeTrace({
      harness: "claude",
      sessionId: "sess-Y",
      sourcePath: "/x",
      cwd: "/y",
      startedAt: "2024-06-01T12:00:00Z",
      endedAt: "2024-06-01T12:01:00Z",
      model: "opus",
      events: [{ kind: "meta", ts: 1 }],
    });

    const s0 = store.status();
    assert.equal(s0.traces, 0);
    assert.equal(s0.knowledge, 0);
    assert.equal(s0.lastIngest, null);

    store.ingest(trace1);
    store.ingest(trace2);

    const s1 = store.status();
    assert.equal(s1.traces, 2);
    assert.equal(s1.knowledge, 0);
    assert.ok(s1.lastIngest);
    // lastIngest should be a valid ISO string
    assert.ok(!isNaN(Date.parse(s1.lastIngest)));
  });

  it("ingest writes valid JSONL with header on line 1", () => {
    const trace = sampleTrace();
    store.ingest(trace);

    const filePath = path.join(tmpDir, "traces", "dsh-sess-001.jsonl");
    const raw = fs.readFileSync(filePath, "utf8");
    const lines = raw.split("\n").filter((l) => l.trim() !== "");

    // Line 1 is header
    const header = JSON.parse(lines[0]);
    assert.equal(header.harness, "dsh");
    assert.equal(header.sessionId, "sess-001");
    assert.ok(!header.events);

    // Remaining lines are events
    assert.equal(lines.length, 4); // 1 header + 3 events
    const ev0 = JSON.parse(lines[1]);
    assert.equal(ev0.kind, "prompt");
    assert.equal(ev0.text, "list files");
  });

  it("re-ingest with different content replaces file", () => {
    const trace1 = sampleTrace();
    store.ingest(trace1);

    const trace2 = makeTrace({
      harness: "dsh",
      sessionId: "sess-001",
      sourcePath: "/new/path",
      cwd: "/new/cwd",
      startedAt: "2024-07-01T00:00:00Z",
      endedAt: "2024-07-01T00:01:00Z",
      model: "new-model",
      events: [{ kind: "prompt", text: "updated", ts: 1 }],
    });
    store.ingest(trace2);

    const retrieved = store.get("sess-001");
    assert.equal(retrieved.model, "new-model");
    assert.equal(retrieved.events.length, 1);
    assert.equal(retrieved.events[0].text, "updated");

    // Still only one file
    const files = fs.readdirSync(path.join(tmpDir, "traces"));
    assert.equal(files.length, 1);
  });

  it("ingestMany: persists all traces via a single index write; idempotent", () => {
    const mk = (id) => makeTrace({ harness: "notes", sessionId: id, sourcePath: "/p/" + id, cwd: "/p",
      startedAt: "2026-01-01T00:00:00.000Z", endedAt: "2026-01-01T00:00:01.000Z", model: "t-model",
      events: [{ kind: "prompt", role: "user", text: "hello " + id, ts: 1 }] });
    const a = mk("bulk-1"), b = mk("bulk-2");
    assert.equal(store.ingestMany([a, b]), 2);
    assert.ok(store.get("bulk-1")); assert.ok(store.get("bulk-2"));
    const before = Object.keys(store.entries()).length;
    store.ingestMany([a]); // re-ingest one: replaces, no duplicate
    assert.equal(Object.keys(store.entries()).length, before);
    assert.equal(store.ingestMany([]), 0); // empty is a no-op, no crash
  });
});

