"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs"); const os = require("os"); const path = require("path");
const home = fs.mkdtempSync(path.join(os.tmpdir(), "ratta-share-"));
process.env.RATTA_HOME = home;
const share = require("../src/share");

test("share: create -> resolve -> idempotent reuse", () => {
  const a = share.create("sess-123", { label: "note" });
  assert.match(a.code, /^[A-Za-z0-9_-]{10}$/);
  assert.equal(share.resolve(a.code), "sess-123");
  const b = share.create("sess-123", {});
  assert.equal(b.reused, true); assert.equal(b.code, a.code);
});
test("share: list + remove; unknown code -> null", () => {
  const c = share.create("sess-456", {});
  assert.ok(share.list().some((s) => s.sessionId === "sess-456"));
  assert.equal(share.resolve("nope"), null);
  assert.equal(share.remove(c.code), true);
  assert.equal(share.resolve(c.code), null);
});
test("share: urlFor uses base", () => {
  assert.equal(share.urlFor("abc123defg", "http://host:1/").url, undefined);
  assert.equal(share.urlFor("abc123defg", "http://host:1"), "http://host:1/s/abc123defg");
});
