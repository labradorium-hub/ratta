"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { makeTrace } = require("../src/model");
const { distill } = require("../src/distill");

describe("distill", () => {
  function traceA() {
    return makeTrace({
      harness: "dsh",
      sessionId: "sess-A",
      sourcePath: "/tmp/a",
      cwd: "/project",
      startedAt: "2024-06-01T10:00:00Z",
      endedAt: "2024-06-01T10:05:00Z",
      model: "claude-sonnet-4",
      events: [
        { kind: "prompt", text: "run tests", ts: 1 },
        { kind: "tool", name: "bash", ok: false, text: "npm test", ts: 2 },
        { kind: "command", text: "npm install", ts: 3 },
        { kind: "command", text: "npm test", ts: 4 },
        { kind: "file", name: "src/index.js", ts: 5 },
      ],
    });
  }

  function traceB() {
    return makeTrace({
      harness: "dsh",
      sessionId: "sess-B",
      sourcePath: "/tmp/b",
      cwd: "/project",
      startedAt: "2024-06-01T11:00:00Z",
      endedAt: "2024-06-01T11:05:00Z",
      model: "claude-sonnet-4",
      events: [
        { kind: "prompt", text: "run tests again", ts: 1 },
        { kind: "tool", name: "bash", ok: true, text: "npm test", ts: 2 },
        { kind: "command", text: "npm install", ts: 3 },
        { kind: "command", text: "npm test", ts: 4 },
        { kind: "file", name: "src/index.js", ts: 5 },
      ],
    });
  }

  it("error-then-success across traces produces an error_fix card with correct sources", () => {
    const traces = [traceA(), traceB()];
    const cards = distill(traces);

    const errorFixCards = cards.filter((c) => c.type === "error_fix");
    assert.ok(errorFixCards.length >= 1, "Expected at least one error_fix card");

    const card = errorFixCards[0];
    assert.ok(card.sources.includes("sess-A"), "sources should include failing session");
    assert.ok(card.sources.includes("sess-B"), "sources should include succeeding session");
    assert.equal(card.type, "error_fix");
    assert.ok(card.title.includes("bash"), "title should mention the tool name");
  });

  it("repeated identical command sequence produces a workflow card", () => {
    const traces = [traceA(), traceB()];
    const cards = distill(traces);

    const workflowCards = cards.filter((c) => c.type === "workflow");
    assert.ok(workflowCards.length >= 1, "Expected at least one workflow card");

    const card = workflowCards.find((c) => c.body.includes("npm install") && c.body.includes("npm test"));
    assert.ok(card, "Expected a workflow card citing npm install -> npm test");
    assert.ok(card.sources.includes("sess-A"));
    assert.ok(card.sources.includes("sess-B"));
  });

  it("file_hotspot card produced for files touched in multiple traces", () => {
    const traces = [traceA(), traceB()];
    const cards = distill(traces);

    const hotspotCards = cards.filter((c) => c.type === "file_hotspot");
    assert.ok(hotspotCards.length >= 1, "Expected at least one file_hotspot card");

    const card = hotspotCards.find((c) => c.title.includes("src/index.js"));
    assert.ok(card, "Expected a file_hotspot card for src/index.js");
    assert.ok(card.sources.includes("sess-A"));
    assert.ok(card.sources.includes("sess-B"));
  });

  it("convention card produced for tools used across multiple traces", () => {
    const traces = [traceA(), traceB()];
    const cards = distill(traces);

    const conventionCards = cards.filter((c) => c.type === "convention");
    assert.ok(conventionCards.length >= 1, "Expected at least one convention card");

    const card = conventionCards.find((c) => c.title.includes("bash"));
    assert.ok(card, "Expected a convention card for bash tool");
    assert.ok(card.sources.includes("sess-A"));
    assert.ok(card.sources.includes("sess-B"));
  });

  it("deterministic output: same input produces same cards", () => {
    const traces = [traceA(), traceB()];
    const cards1 = distill(traces);
    const cards2 = distill(traces);

    assert.deepEqual(cards1, cards2);
  });

  it("deterministic output: order of input traces does not affect card content", () => {
    const traces1 = [traceA(), traceB()];
    const traces2 = [traceB(), traceA()];
    const cards1 = distill(traces1);
    const cards2 = distill(traces2);

    assert.deepEqual(cards1, cards2);
  });

  it("each card has required fields", () => {
    const traces = [traceA(), traceB()];
    const cards = distill(traces);

    assert.ok(cards.length > 0, "Should produce at least one card");

    for (const card of cards) {
      assert.ok(typeof card.id === "string" && card.id.length > 0, "card.id must be a non-empty string");
      assert.ok(typeof card.type === "string" && card.type.length > 0, "card.type must be a non-empty string");
      assert.ok(typeof card.title === "string" && card.title.length > 0, "card.title must be a non-empty string");
      assert.ok(typeof card.body === "string" && card.body.length > 0, "card.body must be a non-empty string");
      assert.ok(Array.isArray(card.tags), "card.tags must be an array");
      assert.ok(Array.isArray(card.sources), "card.sources must be an array");
      assert.ok(card.sources.length >= 2, "card.sources must cite at least 2 traces");
      assert.ok(typeof card.confidence === "number", "card.confidence must be a number");
      assert.ok(card.confidence > 0 && card.confidence <= 1, "card.confidence must be in (0, 1]");
      assert.ok(typeof card.createdAt === "string", "card.createdAt must be a string");
    }
  });

  it("empty traces produce empty cards", () => {
    const cards = distill([]);
    assert.deepEqual(cards, []);
  });

  it("single trace with no repeats produces no cards", () => {
    const trace = makeTrace({
      harness: "dsh",
      sessionId: "sess-solo",
      sourcePath: "/tmp/s",
      cwd: "/project",
      startedAt: "2024-06-01T10:00:00Z",
      endedAt: "2024-06-01T10:05:00Z",
      model: "claude-sonnet-4",
      events: [
        { kind: "tool", name: "bash", ok: false, ts: 1 },
        { kind: "command", text: "ls", ts: 2 },
        { kind: "file", name: "a.js", ts: 3 },
      ],
    });

    const cards = distill([trace]);
    assert.deepEqual(cards, []);
  });

  it("error_fix sources array contains exactly the failing and succeeding sessionIds", () => {
    const traces = [traceA(), traceB()];
    const cards = distill(traces);

    const errorFixCards = cards.filter((c) => c.type === "error_fix");
    assert.ok(errorFixCards.length >= 1);

    const card = errorFixCards[0];
    // sources should contain exactly sess-A and sess-B (sorted)
    assert.deepEqual([...card.sources].sort(), ["sess-A", "sess-B"]);
  });
});
