"use strict";

const { test, describe, before, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");

const notesAdapter = require("../src/adapters/notes");
const store = require("../src/store");
const { search } = require("../src/search");

const FIXTURE_MD = [
  "---",
  "title: Test Notes",
  "description: A fixture for testing",
  "tags: [alpha, beta]",
  "---",
  "",
  "## Section One",
  "This is the first section with quux in it.",
  "",
  "## Section Two",
  "Second section content.",
  "",
].join("\n");

let tmpHome;
let tmpNotesDir;
let origRattaHome;

before(() => {
  origRattaHome = process.env.RATTA_HOME;
  tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "ratta-test-"));
  process.env.RATTA_HOME = tmpHome;
  tmpNotesDir = fs.mkdtempSync(path.join(os.tmpdir(), "ratta-notes-"));
});

after(() => {
  if (origRattaHome !== undefined) {
    process.env.RATTA_HOME = origRattaHome;
  } else {
    delete process.env.RATTA_HOME;
  }
  fs.rmSync(tmpHome, { recursive: true, force: true });
  fs.rmSync(tmpNotesDir, { recursive: true, force: true });
});

describe("notes adapter", () => {
  test("parseEvents returns harness 'notes' with correct event structure", () => {
    const trace = notesAdapter.parseEvents(FIXTURE_MD, {
      sessionId: "test-session-1",
      sourcePath: "/tmp/test.md",
      cwd: "/tmp",
      startedAt: "2024-01-01T00:00:00.000Z",
      endedAt: "2024-01-01T00:00:00.000Z",
    });

    assert.strictEqual(trace.harness, "notes");

    // First event should be kind 'meta' with title and tags in meta
    const firstEvent = trace.events[0];
    assert.strictEqual(firstEvent.kind, "meta");
    assert.strictEqual(firstEvent.meta.title, "Test Notes");
    assert.deepStrictEqual(firstEvent.meta.tags, ["alpha", "beta"]);

    // Subsequent events should be kind 'prompt' with heading in meta
    assert.ok(trace.events.length >= 3, "should have meta + at least 2 section events");

    const sectionOne = trace.events[1];
    assert.strictEqual(sectionOne.kind, "prompt");
    assert.strictEqual(sectionOne.meta.heading, "Section One");

    const sectionTwo = trace.events[2];
    assert.strictEqual(sectionTwo.kind, "prompt");
    assert.strictEqual(sectionTwo.meta.heading, "Section Two");
  });

  test("sessionId is stable (same file path produces same id)", () => {
    const filePath = path.join(tmpNotesDir, "stable-test.md");
    fs.writeFileSync(filePath, FIXTURE_MD, "utf8");

    const trace1 = notesAdapter.parseFile(filePath);
    const trace2 = notesAdapter.parseFile(filePath);

    assert.ok(trace1, "parseFile should return a trace");
    assert.ok(trace2, "parseFile should return a trace on second call");
    assert.strictEqual(trace1.sessionId, trace2.sessionId);
  });

  test("store.ingest same trace twice is idempotent (traces count stays 1)", () => {
    const trace = notesAdapter.parseEvents(FIXTURE_MD, {
      sessionId: "idempotent-test",
      sourcePath: "/tmp/idempotent.md",
      cwd: "/tmp",
      startedAt: "2024-01-01T00:00:00.000Z",
      endedAt: "2024-01-01T00:00:00.000Z",
    });

    store.ingest(trace);
    store.ingest(trace);

    const status = store.status();
    assert.strictEqual(status.traces, 1);
  });

  test("search('quux') returns the ingested notes trace", () => {
    const trace = notesAdapter.parseEvents(FIXTURE_MD, {
      sessionId: "search-test",
      sourcePath: "/tmp/search-test.md",
      cwd: "/tmp",
      startedAt: "2024-01-01T00:00:00.000Z",
      endedAt: "2024-01-01T00:00:00.000Z",
    });

    store.ingest(trace);

    const hits = search("quux", { traces: [trace], knowledge: [] });
    assert.ok(hits.length > 0, "search should return at least one hit");
    assert.strictEqual(hits[0].id, "search-test");
    assert.strictEqual(hits[0].type, "trace");
  });
});
