"use strict";

const { test, describe, after } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const os = require("os");
const { Readable } = require("stream");

// Set up temp RATTA_HOME before requiring store
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ratta-ship-test-"));
process.env.RATTA_HOME = tmpDir;

const store = require("../src/store");
const { createServer } = require("../src/mcp-http");
const { parseEvents } = require("../src/adapters/claude");

/**
 * buildShipPayload: given a claude JSONL string, produce an array of trace objects.
 * @param {string} jsonl
 * @returns {Array<object>}
 */
function buildShipPayload(jsonl) {
  return [parseEvents(jsonl, { sessionId: "test-session", cwd: "/test", sourcePath: "test.jsonl" })];
}

// Helper to create a mock req for the handler
function makeReq(method, url, body, headers = {}) {
  const req = new Readable({ read() {} });
  req.push(body);
  req.push(null);
  req.method = method;
  req.url = url;
  req.headers = { host: "localhost", ...headers };
  return req;
}

// Helper to create a mock res for the handler
function makeRes() {
  const chunks = [];
  let statusCode = null;
  let ended = false;
  let resolveEnd;
  const endPromise = new Promise((r) => { resolveEnd = r; });

  const res = {
    writeHead(status, hdrs) {
      statusCode = status;
      res._headers = hdrs;
    },
    end(payload) {
      if (payload != null) chunks.push(payload);
      ended = true;
      resolveEnd();
    },
    get statusCode() { return statusCode; },
    get body() { return chunks.join(""); },
    get ended() { return ended; },
    done: endPromise,
  };
  return res;
}

describe("POST /ingest", () => {
  const handleMessage = () => ({ jsonrpc: "2.0", id: null, result: {} });

  test("buildShipPayload produces valid traces from claude JSONL", () => {
    const jsonl = [
      JSON.stringify({
        type: "user",
        timestamp: "2024-01-01T00:00:00.000Z",
        message: { content: "hello" },
      }),
      JSON.stringify({
        type: "assistant",
        timestamp: "2024-01-01T00:01:00.000Z",
        message: { content: [{ type: "text", text: "hi" }], model: "claude-3" },
      }),
    ].join("\n");

    const traces = buildShipPayload(jsonl);
    assert.equal(traces.length, 1);
    assert.equal(traces[0].harness, "claude");
    assert.equal(traces[0].sessionId, "test-session");
    assert.ok(Array.isArray(traces[0].events));
    assert.ok(traces[0].events.length >= 2);
  });

  test("POST /ingest with 2 valid traces → accepted:2", async () => {
    const { handler } = createServer({ handleMessage, token: null, store });

    const trace1 = {
      harness: "claude",
      sessionId: "ship-test-1",
      sourcePath: "t1.jsonl",
      cwd: "/tmp",
      startedAt: "2024-01-01T00:00:00.000Z",
      endedAt: "2024-01-01T00:01:00.000Z",
      model: "claude-3",
      events: [{ kind: "prompt", role: "user", text: "hi" }],
    };
    const trace2 = {
      harness: "claude",
      sessionId: "ship-test-2",
      sourcePath: "t2.jsonl",
      cwd: "/tmp",
      startedAt: "2024-01-01T00:00:00.000Z",
      endedAt: "2024-01-01T00:01:00.000Z",
      model: "claude-3",
      events: [{ kind: "prompt", role: "user", text: "hello" }],
    };

    const body = JSON.stringify([trace1, trace2]);
    const req = makeReq("POST", "/ingest", body);
    const res = makeRes();

    await handler(req, res);
    await res.done;

    const result = JSON.parse(res.body);
    assert.equal(result.accepted, 2);
    assert.equal(result.rejected, 0);
    assert.equal(result.errors.length, 0);
  });

  test("re-POST same traces → still accepted:2, store.status().traces unchanged (idempotent)", async () => {
    const { handler } = createServer({ handleMessage, token: null, store });

    const trace1 = {
      harness: "claude",
      sessionId: "ship-test-1",
      sourcePath: "t1.jsonl",
      cwd: "/tmp",
      startedAt: "2024-01-01T00:00:00.000Z",
      endedAt: "2024-01-01T00:01:00.000Z",
      model: "claude-3",
      events: [{ kind: "prompt", role: "user", text: "hi" }],
    };
    const trace2 = {
      harness: "claude",
      sessionId: "ship-test-2",
      sourcePath: "t2.jsonl",
      cwd: "/tmp",
      startedAt: "2024-01-01T00:00:00.000Z",
      endedAt: "2024-01-01T00:01:00.000Z",
      model: "claude-3",
      events: [{ kind: "prompt", role: "user", text: "hello" }],
    };

    const body = JSON.stringify([trace1, trace2]);

    // First POST
    const req1 = makeReq("POST", "/ingest", body);
    const res1 = makeRes();
    await handler(req1, res1);
    await res1.done;

    const statusBefore = store.status().traces;

    // Second POST (same traces)
    const req2 = makeReq("POST", "/ingest", body);
    const res2 = makeRes();
    await handler(req2, res2);
    await res2.done;

    const result2 = JSON.parse(res2.body);
    assert.equal(result2.accepted, 2);

    const statusAfter = store.status().traces;
    assert.equal(statusAfter, statusBefore);
  });

  test("POST with 1 invalid (missing sessionId) → rejected:1 with error message", async () => {
    const { handler } = createServer({ handleMessage, token: null, store });

    const invalid = {
      harness: "claude",
      // missing sessionId
      sourcePath: "bad.jsonl",
      cwd: "/tmp",
      startedAt: "2024-01-01T00:00:00.000Z",
      endedAt: "2024-01-01T00:01:00.000Z",
      model: "claude-3",
      events: [],
    };

    const body = JSON.stringify([invalid]);
    const req = makeReq("POST", "/ingest", body);
    const res = makeRes();

    await handler(req, res);
    await res.done;

    const result = JSON.parse(res.body);
    assert.equal(result.accepted, 0);
    assert.equal(result.rejected, 1);
    assert.ok(result.errors.length >= 1);
    assert.ok(result.errors[0].includes("sessionId"));
  });

  test("POST /ingest requires Bearer token when configured", async () => {
    const { handler } = createServer({ handleMessage, token: "secret123", store });

    const body = JSON.stringify([{ harness: "claude", sessionId: "x", events: [] }]);
    const req = makeReq("POST", "/ingest", body);
    const res = makeRes();

    await handler(req, res);
    await res.done;

    assert.equal(res.statusCode, 401);
  });
});

after(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});
