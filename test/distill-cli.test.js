"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs"), os = require("os"), path = require("path");
const { spawnSync } = require("child_process");
const home = fs.mkdtempSync(path.join(os.tmpdir(), "ratta-dcli-"));
fs.mkdirSync(path.join(home, "knowledge"), { recursive: true });
const K = path.join(home, "knowledge", "llm-card-0000.json");
fs.writeFileSync(K, JSON.stringify({ id: "llm-card-0000", type: "insight", title: "Curated lesson", body: "keep me", tags: [], sources: ["x"], confidence: 0.85, method: "llm" }));
const run = (a) => spawnSync(process.execPath, [path.join(__dirname, "..", "bin", "ratta.js"), ...a], { env: { ...process.env, RATTA_HOME: home }, encoding: "utf8" });

test("plain distill preserves curated LLM cards + stamps status", () => {
  const r = run(["distill"]);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(fs.existsSync(K), "curated card must survive a plain distill");
  const c = JSON.parse(fs.readFileSync(K, "utf8"));
  assert.equal(c.status, "candidate"); // llm defaults to candidate
});
test("--full regenerates from scratch (drops prior LLM cards)", () => {
  const r = run(["distill", "--full"]);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!fs.existsSync(K), "--full should clear the prior curated card");
});
