"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { generate, cardToSkill, safeName } = require("../src/skills");
const NAME_RE = /^[a-z0-9][a-z0-9-]*$/;

const cards = [
  { id: "c1", type: "error_fix", title: "Fix: i225 cold-boot watchdog", body: "Set a watchdog cron; flash NVM 1.94.", tags: ["nic", "watchdog"], confidence: 0.7, sources: ["s1"] },
  { id: "c2", type: "workflow", title: "Deploy via git pull", body: "git pull then restart service.", tags: ["deploy"], confidence: 0.4, sources: ["s2", "s3"] },
];

test("cardToSkill: valid Agent-Skill frontmatter (name+description, body)", () => {
  const s = cardToSkill(cards[0], new Set());
  assert.match(s.name, NAME_RE);
  assert.ok(s.name.length <= 64);
  assert.ok(s.markdown.startsWith("---\nname: "));
  assert.match(s.markdown, /\ndescription: .+\n---\n/);
  assert.match(s.markdown, /Set a watchdog cron/);           // body carried
  assert.match(s.markdown, /1 captured session/);            // provenance
  assert.equal(s.file, s.name + "/SKILL.md");
});

test("safeName: sanitizes + falls back", () => {
  assert.equal(safeName("Bad Name!!! 123"), "bad-name-123");
  assert.equal(safeName("___"), "ratta-skill");
});

test("generate: type filter + min-confidence filter + bundle", () => {
  const all = generate(cards);
  assert.equal(all.count, 2);
  assert.equal(all.perCard.length, 2);
  assert.ok(new Set(all.perCard.map((s) => s.name)).size === 2); // unique
  const errs = generate(cards, { type: "error_fix" });
  assert.equal(errs.count, 1);
  const hi = generate(cards, { minConfidence: 0.5 });
  assert.equal(hi.count, 1);
  assert.match(all.bundle.markdown, /Error fix \(1\)/);
  assert.match(all.bundle.markdown, /Workflow \(1\)/);
});
