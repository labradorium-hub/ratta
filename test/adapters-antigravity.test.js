"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");

const ag = require("../src/adapters/antigravity");

const FIX = path.join(__dirname, "fixtures", "antigravity");
const REAL = path.join(FIX, "brain", "9ecdef2f-9523-46d7-83e1-582bc6547a00");
const ART = path.join(FIX, "brain", "aaaaaaaa-1111-2222-3333-444455556666");

test("discover finds brain sessions under a parent root AND a brain dir", () => {
  const viaParent = ag.discover([FIX]);
  const viaBrain = ag.discover([path.join(FIX, "brain")]);
  assert.equal(viaParent.length, 2);
  assert.deepEqual(viaParent.map((s) => s.sessionId).sort(),
    ["9ecdef2f-9523-46d7-83e1-582bc6547a00", "aaaaaaaa-1111-2222-3333-444455556666"]);
  assert.equal(viaBrain.length, 2);
});

test("parseSession maps task.md -> prompt and implementation_plan.md -> response (real fixture)", () => {
  const t = ag.parseSession(REAL);
  assert.equal(t.harness, "antigravity");
  assert.equal(t.sessionId, "9ecdef2f-9523-46d7-83e1-582bc6547a00");
  const kinds = t.events.map((e) => e.kind);
  assert.deepEqual(kinds, ["prompt", "response"]);
  assert.equal(t.events[0].role, "user");
  assert.equal(t.events[0].meta.artifact, "task");
  assert.match(t.events[0].text, /n8n Workflow Review/);
  assert.equal(t.events[1].meta.artifact, "implementation_plan");
  assert.equal(t.events[1].meta.summary, "Plan to update n8n workflows for reliability, testability, and model currency.");
  // metadata updatedAt (nanosecond ISO) trimmed to ms -> valid ISO + numeric ts
  assert.equal(t.events[0].ts, Date.parse("2026-02-09T13:10:28.301Z"));
  assert.ok(t.startedAt.endsWith("Z") && t.endedAt.endsWith("Z"));
  assert.ok(t.startedAt <= t.endedAt);
});

test("parseFiles emits file events for artifacts and tolerates a missing plan", () => {
  const t = ag.parseFiles({
    sessionId: "x", taskText: "# T\nonly a task", planText: "", taskMeta: { updatedAt: "2026-01-01T00:00:00Z" },
    planMeta: {}, artifacts: ["diagram.png", "report.pdf"],
  });
  assert.deepEqual(t.events.map((e) => e.kind), ["prompt", "file", "file"]);
  assert.equal(t.events[1].name, "diagram.png");
  assert.equal(t.events[1].meta.artifact, true);
});

test("parseSession on the artifact fixture includes a file event and skips .resolved/metadata", () => {
  const t = ag.parseSession(ART);
  assert.ok(t.events.some((e) => e.kind === "file" && e.name === "diagram.png"));
  assert.ok(!t.events.some((e) => (e.name || "").endsWith(".metadata.json")));
});

test("parseMetaTime trims nanos to ms and rejects garbage", () => {
  assert.equal(ag.parseMetaTime("2026-02-09T13:10:28.301670100Z"), Date.parse("2026-02-09T13:10:28.301Z"));
  assert.equal(ag.parseMetaTime("not-a-date"), null);
  assert.equal(ag.parseMetaTime(undefined), null);
});

test("ingest is idempotent for an antigravity session", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "ratta-ag-"));
  process.env.RATTA_HOME = home;
  const store = require("../src/store");
  const t = ag.parseSession(REAL);
  store.ingest(t);
  store.ingest(t);
  const idx = JSON.parse(fs.readFileSync(path.join(home, "index.json"), "utf8"));
  assert.equal(Object.keys(idx).filter((k) => k === t.sessionId).length, 1);
  assert.equal(idx[t.sessionId].harness, "antigravity");
  fs.rmSync(home, { recursive: true, force: true });
});
