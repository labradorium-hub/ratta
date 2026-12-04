"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs"), os = require("os"), path = require("path");
process.env.RATTA_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "ratta-appr-"));
const ap = require("../src/approvals");
const H = { title: "Heuristic thing", method: "heuristic" };
const L = { title: "LLM thing", method: "llm" };

test("default status: heuristic approved, llm candidate", () => {
  assert.equal(ap.statusFor(H), "approved");
  assert.equal(ap.statusFor(L), "candidate");
});
test("explicit approval/rejection overrides + survives, apply dropRejected", () => {
  ap.set(L, "approved"); assert.equal(ap.statusFor(L), "approved");
  ap.set(H, "rejected"); assert.equal(ap.statusFor(H), "rejected");
  const out = ap.apply([H, L], { dropRejected: true });
  assert.equal(out.length, 1); assert.equal(out[0].title, "LLM thing");
});
