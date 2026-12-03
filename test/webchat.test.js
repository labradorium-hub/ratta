"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");

const { normalizeMessages } = require("../src/webchat");

test("webchat: role mapping + harness for both sites, ts numeric+ordered", () => {
  const t = normalizeMessages(
    [{ role: "user", content: "q1" }, { role: "assistant", content: "a1", model: "gpt-x" }, { role: "user", content: "q2" }],
    { site: "claude", sessionId: "s1", url: "https://claude.ai/c/s1" }
  );
  assert.equal(t.harness, "claude-web");
  assert.deepEqual(t.events.map((e) => e.kind), ["prompt", "response", "prompt"]);
  assert.deepEqual(t.events.map((e) => e.role), ["user", "assistant", "user"]);
  t.events.forEach((e) => { assert.equal(typeof e.ts, "number"); assert.ok(Number.isFinite(e.ts) && e.ts > 0); });
  assert.deepEqual(t.events.map((e) => e.ts), [...t.events.map((e) => e.ts)].sort((a, b) => a - b));
  assert.equal(t.events[1].meta.model, "gpt-x");
  const g = normalizeMessages([{ role: "user", content: "hi" }], { site: "chatgpt", sessionId: "g1" });
  assert.equal(g.harness, "chatgpt-web");
});

test("webchat: ISO string ts -> epoch-ms; content arrays flattened", () => {
  const t = normalizeMessages(
    [{ role: "user", content: [{ type: "text", text: "part1 " }, { type: "text", text: "part2" }], ts: "2026-01-02T03:04:05.000Z" }],
    { site: "claude", sessionId: "s2" }
  );
  assert.equal(t.events[0].ts, Date.parse("2026-01-02T03:04:05.000Z"));
  assert.equal(t.events[0].text, "part1 part2");
});

test("webchat: empty messages -> valid trace with zero events", () => {
  const t = normalizeMessages([], { site: "claude", sessionId: "empty1" });
  assert.equal(t.events.length, 0);
  assert.ok(t.startedAt.endsWith("Z") && t.endedAt.endsWith("Z"));
});

test("webchat: idempotent via store + CLI ingest webchat --from", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "ratta-web-"));
  const file = path.join(home, "dump.json");
  fs.writeFileSync(file, JSON.stringify([
    { site: "claude", sessionId: "conv-abc", url: "https://claude.ai/c/conv-abc",
      messages: [{ role: "user", content: "deploy the mcp", ts: 1000 }, { role: "assistant", content: "done", ts: 2000 }] },
  ]));
  const bin = path.join(__dirname, "..", "bin", "ratta.js");
  for (let i = 0; i < 2; i++)
    execFileSync(process.execPath, [bin, "ingest", "webchat", "--from", file], { env: { ...process.env, RATTA_HOME: home }, stdio: "pipe" });
  const idx = JSON.parse(fs.readFileSync(path.join(home, "index.json"), "utf8"));
  assert.equal(Object.keys(idx).length, 1);
  assert.equal(idx["conv-abc"].harness, "claude-web");
  fs.rmSync(home, { recursive: true, force: true });
});
