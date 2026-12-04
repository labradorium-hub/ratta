"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const llm = require("../src/llm");
const orig = global.fetch;
const CFG = { baseUrl: "http://x/v1", model: "m" };

test("chat: retries a transient ECONN then succeeds", async () => {
  let n = 0;
  global.fetch = async () => { if (++n <= 2) throw new Error("ECONNREFUSED"); return { ok: true, async json() { return { choices: [{ message: { content: "hello" } }] }; } }; };
  try { assert.equal(await llm.chat({ ...CFG, system: "s", user: "u", recoveryMs: 0 }), "hello"); } finally { global.fetch = orig; }
});
test("chat: non-retriable 400 throws immediately", async () => {
  let n = 0;
  global.fetch = async () => { n++; return { ok: false, status: 400, async text() { return "bad"; } }; };
  try { await assert.rejects(() => llm.chat({ ...CFG, user: "u", retries: 2 })); assert.equal(n, 1); } finally { global.fetch = orig; }
});
test("extractJson: fenced, raw, and garbage", () => {
  assert.deepEqual(llm.extractJson('```json\n[{"a":1}]\n```'), [{ a: 1 }]);
  assert.deepEqual(llm.extractJson('here: [{"a":1}] done'), [{ a: 1 }]);
  assert.equal(llm.extractJson("no json here"), null);
});
test("resolveModel/probe: uses served models; down => throws", async () => {
  global.fetch = async () => ({ ok: true, async json() { return { data: [{ id: "flash-next-mtp" }] }; } });
  try { assert.equal(await llm.resolveModel("http://x/v1", "auto"), "flash-next-mtp"); assert.equal((await llm.probe("http://x/v1")).ok, true); }
  finally { global.fetch = orig; }
  global.fetch = async () => { throw new Error("ECONNREFUSED"); };
  try { assert.equal((await llm.probe("http://x/v1")).ok, false); await assert.rejects(() => llm.resolveModel("http://x/v1", "auto")); }
  finally { global.fetch = orig; }
});
