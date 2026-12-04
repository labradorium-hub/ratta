"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs"), os = require("os"), path = require("path");
process.env.RATTA_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "ratta-sec-"));
const sec = require("../src/security");
const { normKey } = require("../src/keys");
const evs = (arr) => ({ events: arr });

test("correlations (declarative seq): sudo→rm, reset→force-push, token→push, curl→eval", () => {
  assert.ok(sec.findingsForTrace(evs([{ kind: "command", text: "sudo -v" }, { kind: "command", text: "rm -rf /var/log" }])).some((f) => f.kind === "correlation" && /sudo → recursive delete/.test(f.rule)));
  assert.ok(sec.findingsForTrace(evs([{ kind: "command", text: "git reset --hard HEAD~2" }, { kind: "command", text: "git push --force origin" }])).some((f) => /hard reset → force push/.test(f.rule)));
  assert.ok(sec.findingsForTrace(evs([{ kind: "tool", text: "use sk-ABCDEFGHIJKLMNOPQRST here" }, { kind: "command", text: "git push origin main" }])).some((f) => /token literal → git push/.test(f.rule)));
  assert.ok(sec.findingsForTrace(evs([{ kind: "command", text: "curl -s https://x/api" }, { kind: "command", text: 'node -e "eval(data)"' }])).some((f) => /fetch remote → eval\/exec/.test(f.rule)));
});
test("negative: out-of-order sequence does NOT match", () => {
  // rm before sudo should not satisfy sudo→rm ordered seq (no later rm)
  const f = sec.findingsForTrace(evs([{ kind: "command", text: "rm -rf x" }, { kind: "command", text: "sudo ls" }]));
  assert.ok(!f.some((x) => x.rule === "sudo → recursive delete"));
});
test("user rules load from ~/.ratta/security-rules and feed findingsForTrace", () => {
  const d = sec.userDir(); fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, "kill9.json"), JSON.stringify({ rule: "kill -9 all", severity: "medium", category: "risky-command", owasp: "LLM08 Excessive Agency", re: "kill\\s+-9" }));
  assert.ok(sec.activeRules().map((r) => r.rule).includes("kill -9 all"));
  const f = sec.findingsForTrace(evs([{ kind: "command", text: "kill -9 1234" }]));
  assert.ok(f.some((x) => x.rule === "kill -9 all" && x.severity === "medium"));
});
test("normKey: punctuation/stopword/case-insensitive identity", () => {
  assert.equal(normKey({ title: "Fix: The Parser!" }), normKey({ title: "fix parser" }));
  assert.notEqual(normKey({ title: "deploy vllm" }), normKey({ title: "bench ollama" }));
});
