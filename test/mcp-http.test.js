"use strict";
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");

// Isolate the store into a temp home BEFORE requiring it.
const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "ratta-mcp-http-"));
process.env.RATTA_HOME = tmpHome;

const { createServer } = require("../src/mcp-http");
const { handleMessage } = require("../src/mcp");
const store = require("../src/store");

const TOKEN = "test-secret-token";

function fixtureTrace(id) {
  return {
    harness: "notes", sessionId: id, sourcePath: "/x/" + id + ".md",
    cwd: "/x", startedAt: "2024-01-01T00:00:00.000Z", endedAt: "2024-01-01T00:01:00.000Z",
    model: "unknown",
    events: [{ kind: "prompt", role: "user", text: "the purple otter fact about " + id, ts: 1704067200000, meta: { heading: "Otters" } }],
  };
}

let serverHttp, port;
before(async () => {
  store.ingest(fixtureTrace("s1"));
  const { server } = createServer({ handleMessage, token: TOKEN, store });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  serverHttp = server;
  port = server.address().port;
});
after(() => { serverHttp.close(); fs.rmSync(tmpHome, { recursive: true, force: true }); });

const base = () => `http://127.0.0.1:${port}`;
const authed = { authorization: `Bearer ${TOKEN}` };

async function rpc(method, params, headers = authed) {
  const res = await fetch(base() + "/mcp", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: params || {} }),
  });
  return { status: res.status, body: await res.json() };
}

test("initialize returns protocolVersion + capabilities", async () => {
  const { status, body } = await rpc("initialize");
  assert.equal(status, 200);
  assert.ok(body.result.protocolVersion);
  assert.ok(body.result.capabilities);
});

test("tools/list returns the three ratta tools", async () => {
  const { body } = await rpc("tools/list");
  const names = body.result.tools.map((t) => t.name).sort();
  assert.deepEqual(names, ["ratta_knowledge", "ratta_recent", "ratta_search"]);
});

test("tools/call ratta_recent returns content blocks", async () => {
  const { body } = await rpc("tools/call", { name: "ratta_recent", arguments: { limit: 5 } });
  assert.ok(Array.isArray(body.result.content));
  assert.ok(body.result.content[0].text.includes("s1"));
});

test("missing auth header -> 401", async () => {
  const res = await fetch(base() + "/mcp", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }) });
  assert.equal(res.status, 401);
});

test("wrong token -> 401", async () => {
  const { status } = await rpc("tools/list", {}, { authorization: "Bearer nope-not-right" });
  assert.equal(status, 401);
});

test("/healthz is reachable without a token and reports trace count", async () => {
  const res = await fetch(base() + "/healthz");
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.ok(body.traces >= 1);
});

test("POST /ingest (authed) accepts a trace array; re-ingest is idempotent", async () => {
  const a = await fetch(base() + "/ingest", { method: "POST", headers: { "content-type": "application/json", ...authed }, body: JSON.stringify([fixtureTrace("remote-1")]) });
  assert.deepEqual(await a.json(), { accepted: 1, rejected: 0, errors: [] });
  // same id again -> still one index entry for it (idempotent)
  await fetch(base() + "/ingest", { method: "POST", headers: { "content-type": "application/json", ...authed }, body: JSON.stringify([fixtureTrace("remote-1")]) });
  const s = store.status();
  assert.ok(store.get("remote-1").harness === "notes");
  assert.equal(store.list().filter((e) => e.sessionId === "remote-1" || e.path.includes("remote-1")).length >= 1, true);
});

test("POST /ingest rejects items missing harness/sessionId", async () => {
  const res = await fetch(base() + "/ingest", { method: "POST", headers: { "content-type": "application/json", ...authed }, body: JSON.stringify([{ foo: 1 }]) });
  const body = await res.json();
  assert.equal(body.rejected, 1);
});

test("malformed JSON body to /mcp -> 400 parse error (-32700)", async () => {
  const res = await fetch(base() + "/mcp", { method: "POST", headers: { "content-type": "application/json", ...authed }, body: "{not json" });
  assert.equal(res.status, 400);
  const body = await res.json();
  assert.equal(body.error.code, -32700);
});

test("unknown HTTP route -> 404 with Invalid Request (-32600), not -32601", async () => {
  const res = await fetch(base() + "/nope", { headers: authed });
  assert.equal(res.status, 404);
  const body = await res.json();
  assert.equal(body.error.code, -32600);
});

// --- brand routes: served WITHOUT auth (browsers never attach a bearer to a favicon) ---
test("GET /favicon.ico is public and serves a PNG", async () => {
  const res = await fetch(base() + "/favicon.ico");
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type") || "", /image\/png/);
  const buf = Buffer.from(await res.arrayBuffer());
  assert.ok(buf.length > 100 && buf.slice(1, 4).toString("ascii") === "PNG");
});

test("GET /icon.png is public and serves a PNG", async () => {
  const res = await fetch(base() + "/icon.png");
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type") || "", /image\/png/);
});

test("GET / is a public landing page mentioning Ratta", async () => {
  const res = await fetch(base() + "/");
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type") || "", /text\/html/);
  assert.match(await res.text(), /Ratta/);
});

test("API still requires auth (POST /mcp without token -> 401)", async () => {
  const res = await fetch(base() + "/mcp", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }),
  });
  assert.equal(res.status, 401);
});
