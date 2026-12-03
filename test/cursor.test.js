"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const cursor = require("../src/adapters/cursor");

test("cursor: extracts chat events from a throwaway state.vscdb (numeric ts)", (t) => {
  if (!cursor.hasSqlite) { t.skip("node:sqlite unavailable"); return; }
  const { DatabaseSync } = require("node:sqlite");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ratta-cursor-"));
  const ws = path.join(dir, "ws-hash-1"); fs.mkdirSync(ws);
  const db = new DatabaseSync(path.join(ws, "state.vscdb"));
  db.exec("CREATE TABLE ItemTable (key TEXT PRIMARY KEY, value BLOB)");
  const chat = JSON.stringify([{ role: "user", content: "build the cursor adapter" }, { role: "assistant", content: "using workspaceStorage" }]);
  db.prepare("INSERT INTO ItemTable(key,value) VALUES(?,?)").run("interactive.sessions", Buffer.from(chat, "utf8"));
  db.close();
  const found = cursor.discover([dir]);
  assert.equal(found.length, 1);
  assert.equal(found[0].sessionId, "ws-hash-1");
  const trace = cursor.parseSession(found[0].db, { sessionId: found[0].sessionId });
  const kinds = trace.events.map((e) => e.kind);
  assert.ok(kinds.includes("prompt") && kinds.includes("response"), kinds.join(","));
  trace.events.forEach((e) => { assert.equal(typeof e.ts, "number"); assert.ok(Number.isFinite(e.ts) && e.ts > 0); });
  fs.rmSync(dir, { recursive: true, force: true });
});

test("cursor: non-sqlite dir -> discover 0 and parseSession null (graceful skip)", (t) => {
  if (!cursor.hasSqlite) { t.skip("node:sqlite unavailable"); return; }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ratta-cursor2-"));
  fs.writeFileSync(path.join(dir, "note.txt"), "hi"); // no ws subdir/state.vscdb
  assert.equal(cursor.discover([dir]).length, 0);
  assert.equal(cursor.parseSession(path.join(dir, "missing.vscdb")), null);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("cursor: parseEvents(messages, noMeta) does not throw", () => {
  const tr = cursor.parseEvents([{ role: "user", content: "hi" }]);
  assert.equal(tr.harness, "cursor");
  assert.equal(tr.events[0].kind, "prompt");
});
