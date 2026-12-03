"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const install = require("../src/install");

test("install: claude stdio command", () => {
  const r = install.buildRegistration({ client: "claude", transport: "stdio" });
  assert.equal(r.kind, "command");
  assert.match(r.text, /^claude mcp add ratta -- node .*bin[\\/]ratta-mcp\.js$/);
  assert.deepEqual(r.argv.slice(0, 5), ["claude", "mcp", "add", "ratta", "--"]);
});

test("install: claude http command carries url + bearer header", () => {
  const r = install.buildRegistration({ client: "claude", transport: "http", host: "10.0.0.5", port: 8791, token: "TOK" });
  assert.equal(r.kind, "command");
  assert.match(r.text, /--transport http ratta http:\/\/10\.0\.0\.5:8791\/mcp/);
  assert.match(r.text, /Authorization: Bearer TOK/);
});

test("install: codex emits TOML, cursor/generic emit JSON", () => {
  assert.equal(install.buildRegistration({ client: "codex", transport: "stdio" }).kind, "toml");
  const json = install.buildRegistration({ client: "cursor", transport: "stdio" });
  assert.equal(json.kind, "json");
  const parsed = JSON.parse(json.text);
  assert.ok(parsed.mcpServers.ratta.command);
  const http = JSON.parse(install.buildRegistration({ client: "generic", transport: "http", url: "http://h:1", token: "t" }).text);
  assert.match(http.mcpServers.ratta.url, /^http:\/\/h:1\/mcp$/);
});

test("install: dsh cordis row contains serverName ratta", () => {
  const r = install.buildRegistration({ client: "dsh", transport: "stdio" });
  assert.equal(r.kind, "yaml");
  assert.match(r.text, /serverName: ratta/);
});

test("install: insertCordisRow is idempotent (added once, not duplicated, replace works)", () => {
  const row = install.buildRegistration({ client: "dsh", transport: "stdio" }).text;
  const base = "plugins:\n  - id: foo\n";
  const a = install.insertCordisRow(base, row);
  assert.equal(a.action, "added");
  assert.equal((a.text.match(/serverName: ratta/g) || []).length, 1);
  const b = install.insertCordisRow(a.text, row);
  assert.equal(b.action, "exists");
  assert.equal(b.text, a.text);
  const c = install.insertCordisRow(a.text, row, { replace: true });
  assert.equal(c.action, "replaced");
  assert.equal((c.text.match(/serverName: ratta/g) || []).length, 1);
});
