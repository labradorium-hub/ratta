"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { handleMessage } = require("../src/mcp");

describe("mcp", () => {
  it("initialize returns correct JSON-RPC response with serverInfo", () => {
    const response = handleMessage({ method: "initialize", id: 1 });
    assert.equal(response.jsonrpc, "2.0");
    assert.equal(response.id, 1);
    assert.equal(response.result.protocolVersion, "2024-11-05");
    assert.deepEqual(response.result.capabilities, { tools: {} });
    assert.equal(response.result.serverInfo.name, "ratta");
    assert.equal(response.result.serverInfo.version, "0.1.0");
  });

  it("tools/list returns the ratta tools with inputSchema", () => {
    const response = handleMessage({ method: "tools/list", id: 2 });
    assert.equal(response.jsonrpc, "2.0");
    assert.equal(response.id, 2);
    assert.ok(Array.isArray(response.result.tools));
    assert.equal(response.result.tools.length, 5);

    const names = response.result.tools.map((t) => t.name);
    assert.ok(names.includes("ratta_search"));
    assert.ok(names.includes("ratta_knowledge"));
    assert.ok(names.includes("ratta_recent"));
    assert.ok(names.includes("ratta_get"));
    assert.ok(names.includes("ratta_knowledge_context"));

    for (const tool of response.result.tools) {
      assert.ok(tool.inputSchema);
      assert.equal(tool.inputSchema.type, "object");
    }
  });

  it("tools/call ratta_search returns content array", () => {
    const response = handleMessage({
      method: "tools/call",
      id: 3,
      params: {
        name: "ratta_search",
        arguments: { query: "hello", traces: [], knowledge: [] },
      },
    });
    assert.equal(response.jsonrpc, "2.0");
    assert.equal(response.id, 3);
    assert.ok(Array.isArray(response.result.content));
    assert.equal(response.result.content[0].type, "text");
    const parsed = JSON.parse(response.result.content[0].text);
    assert.ok(Array.isArray(parsed));
  });

  it("tools/call ratta_knowledge returns content array", () => {
    const response = handleMessage({
      method: "tools/call",
      id: 4,
      params: {
        name: "ratta_knowledge",
        arguments: { traces: [] },
      },
    });
    assert.equal(response.jsonrpc, "2.0");
    assert.equal(response.id, 4);
    assert.ok(Array.isArray(response.result.content));
    assert.equal(response.result.content[0].type, "text");
  });

  it("tools/call ratta_recent returns content array", () => {
    const response = handleMessage({
      method: "tools/call",
      id: 5,
      params: {
        name: "ratta_recent",
        arguments: {},
      },
    });
    assert.equal(response.jsonrpc, "2.0");
    assert.equal(response.id, 5);
    assert.ok(Array.isArray(response.result.content));
    assert.equal(response.result.content[0].type, "text");
  });

  it("unknown method returns error -32601", () => {
    const response = handleMessage({ method: "bogus", id: 6 });
    assert.equal(response.jsonrpc, "2.0");
    assert.equal(response.id, 6);
    assert.equal(response.error.code, -32601);
  });
});
