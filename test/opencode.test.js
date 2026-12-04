"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs"), os = require("os"), path = require("path");
let DatabaseSync = null; try { DatabaseSync = require("node:sqlite").DatabaseSync; } catch {}
const oc = require("../src/adapters/opencode");

function makeDb(p) {
  const db = new DatabaseSync(p);
  db.exec("create table session(id text primary key, project_id text, directory text, title text, version text, model text, time_created int, time_updated int);" +
    "create table message(id text primary key, session_id text, time_created int, data text);" +
    "create table part(id text primary key, message_id text, session_id text, time_created int, data text);");
  const S = "insert into session values(?,?,?,?,?,?,?,?)";
  db.prepare(S).run("ses1", "global", "/proj", "My task", "1.0", JSON.stringify({ providerID: "p", modelID: "m1" }), 1700000000000, 1700000001000);
  db.prepare("insert into message values(?,?,?,?)").run("m1", "ses1", 1700000000000, JSON.stringify({ role: "user", time: { created: 1700000000000 } }));
  db.prepare("insert into part values(?,?,?,?,?)").run("p1", "m1", "ses1", 1700000000000, JSON.stringify({ type: "text", text: "do it" }));
  db.prepare("insert into message values(?,?,?,?)").run("m2", "ses1", 1700000000500, JSON.stringify({ role: "assistant", model: { providerID: "p", modelID: "m1" } }));
  db.prepare("insert into part values(?,?,?,?,?)").run("p2", "m2", "ses1", 1700000000500, JSON.stringify({ type: "tool", tool: "bash", state: { status: "completed", input: { command: "ls -la" } } }));
  db.prepare("insert into part values(?,?,?,?,?)").run("p3", "m2", "ses1", 1700000000600, JSON.stringify({ type: "tool", tool: "edit", state: { status: "error", input: { path: "a.py" } } }));
  db.prepare("insert into part values(?,?,?,?,?)").run("p4", "m2", "ses1", 1700000000700, JSON.stringify({ type: "patch", files: [{ relativePath: "a.py" }] }));
  db.prepare("insert into part values(?,?,?,?,?)").run("p5", "m2", "ses1", 1700000000800, JSON.stringify({ type: "step-finish", tokens: { input: 10, output: 5, reasoning: 2, cache: { read: 3, write: 1 } }, cost: 0.01 }));
  db.close();
}

if (DatabaseSync) test("opencode: discover + parse -> canonical trace (kinds + tokens mapped)", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "oc-")); const p = path.join(tmp, "opencode.db"); makeDb(p);
  const d = oc.discover([p]);
  assert.equal(d.length, 1); assert.equal(d[0].sessionId, "ses1"); assert.equal(d[0].db, p);
  const t = oc.parse(p, "ses1");
  assert.equal(t.harness, "opencode"); assert.equal(t.model, "m1"); assert.equal(t.cwd, "/proj");
  const by = {}; for (const e of t.events) by[e.kind] = (by[e.kind] || 0) + 1;
  assert.equal(by.prompt, 1); assert.equal(by.command, 1); assert.equal(by.tool, 1); assert.equal(by.file, 1); assert.equal(by.meta, 1);
  const cmd = t.events.find((e) => e.kind === "command"); assert.equal(cmd.name, "bash"); assert.equal(cmd.text, "ls -la"); assert.equal(cmd.ok, true);
  const tool = t.events.find((e) => e.kind === "tool"); assert.equal(tool.name, "edit"); assert.equal(tool.ok, false);
  const meta = t.events.find((e) => e.kind === "meta"); assert.equal(meta.name, "token_usage"); assert.equal(meta.meta.usage.input, 10); assert.equal(meta.meta.usage.cacheRead, 3);
  assert.ok(Number.isFinite(Date.parse(t.startedAt)) && Number.isFinite(Date.parse(t.endedAt)));
});
if (DatabaseSync) test("opencode: db without a session table -> discover [] (graceful)", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "oc2-")); const p = path.join(tmp, "opencode.db");
  const db = new DatabaseSync(p); db.exec("create table unrelated(x)"); db.close();
  assert.deepEqual(oc.discover([p]), []);
});
