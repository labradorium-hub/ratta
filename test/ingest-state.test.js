"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs"), os = require("os"), path = require("path");
const home = fs.mkdtempSync(path.join(os.tmpdir(), "ratta-istate-"));
process.env.RATTA_HOME = home;
const istate = require("../src/ingest-state");
const src = path.join(home, "src-a.jsonl");
fs.writeFileSync(src, "hello");

test("shouldSkip false for unknown, true after mark, false after content change", () => {
  let st = istate.read();
  assert.equal(istate.shouldSkip(st, src), false);
  istate.mark(st, src); istate.write(st);
  assert.equal(istate.shouldSkip(istate.read(), src), true);
  // same size but bump mtime -> fingerprint changes
  const t = fs.statSync(src).mtimeMs + 5000;
  fs.utimesSync(src, new Date(t), new Date(t));
  assert.equal(istate.shouldSkip(istate.read(), src), false);
});
test("unstatable source is never skipped", () => {
  assert.equal(istate.shouldSkip(istate.read(), path.join(home, "missing.jsonl")), false);
});
