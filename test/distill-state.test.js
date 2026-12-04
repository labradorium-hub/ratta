"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs"), os = require("os"), path = require("path");
process.env.RATTA_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "ratta-dst-"));
const ds = require("../src/distill-state");
const tr = { sessionId: "s", startedAt: "2026-01-01", endedAt: "2026-01-01T01:00", events: [{ kind: "prompt", text: "hi", ts: 1 }] };

test("hash stable + change-detected; mark => not new", () => {
  assert.equal(ds.hash(tr), ds.hash(JSON.parse(JSON.stringify(tr))));
  let st = ds.read();
  assert.equal(ds.isNew(st, tr), true);
  ds.mark(st, tr); assert.equal(ds.isNew(st, tr), false);
  const changed = { ...tr, events: [...tr.events, { kind: "tool", text: "x", ts: 2 }] };
  assert.equal(ds.isNew(st, changed), true); // eventCount differs
});
test("state persists to disk and reloads", () => {
  let st = ds.read(); ds.mark(st, tr); ds.write(st);
  assert.equal(ds.isNew(ds.read(), tr), false);
});
