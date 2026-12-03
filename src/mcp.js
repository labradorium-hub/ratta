"use strict";

const { search } = require("./search");
const { distill } = require("./distill");
const { list, searchableTraces } = require("./store");
const recall = require("./recall");

const TOOLS = [
  {
    name: "ratta_search",
    description: "Search past agent sessions and distilled knowledge across every captured harness (DSH, Claude Code, Codex, Cursor, Antigravity, web chat, and your markdown notes / knowledge folders). Returns ranked hits with source-session provenance.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Search query" },
        harness: { type: "string", description: "Optional: restrict to a harness (dsh|claude|notes)" },
        limit: { type: "number", description: "Optional: max hits to return" },
      },
      required: ["query"],
    },
  },
  {
    name: "ratta_knowledge",
    description: "List the distilled knowledge cards (workflows, error->fix, conventions, file hotspots) captured from past agent work.",
    inputSchema: {
      type: "object",
      properties: {
        type: { type: "string", description: "Optional card type filter" },
      },
    },
  },
  {
    name: "ratta_recent",
    description: "List recent traces from the store",
    inputSchema: {
      type: "object",
      properties: {
        harness: { type: "string", description: "Filter by harness" },
        limit: { type: "number", description: "Max results" },
      },
    },
  },
];

/**
 * Handle a JSON-RPC request object and return a response object.
 * Pure function — no stdin/stdout I/O.
 * @param {object} obj - JSON-RPC request
 * @returns {object} JSON-RPC response
 */
function handleMessage(obj) {
  const { method, id, params } = obj;

  if (method === "initialize") {
    return {
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: { name: "ratta", version: "0.1.0" },
      },
    };
  }

  if (method === "tools/list") {
    return {
      jsonrpc: "2.0",
      id,
      result: { tools: TOOLS },
    };
  }

  if (method === "tools/call") {
    const toolName = params && params.name;
    const args = (params && params.arguments) || {};

    try {
      let result;
      if (toolName === "ratta_search") {
        // Default to searching the WHOLE store server-side (fast, index-backed)
        // so an agent calling this with just a query gets real results; an
        // explicit caller-supplied traces/knowledge still overrides.
        const traces = Array.isArray(args.traces) ? args.traces : searchableTraces(args.harness ? { harness: args.harness } : {});
        const knowledge = Array.isArray(args.knowledge) ? args.knowledge : recall.loadKnowledge();
        result = search(args.query || "", { traces, knowledge });
        if (Number.isFinite(args.limit) && args.limit >= 0) result = result.slice(0, args.limit);
      } else if (toolName === "ratta_knowledge") {
        result = Array.isArray(args.traces) ? distill(args.traces) : recall.storedKnowledge(args.type);
      } else if (toolName === "ratta_recent") {
        result = list({ harness: args.harness, limit: args.limit });
      } else {
        return {
          jsonrpc: "2.0",
          id,
          error: { code: -32601, message: "Unknown method" },
        };
      }

      return {
        jsonrpc: "2.0",
        id,
        result: { content: [{ type: "text", text: JSON.stringify(result) }] },
      };
    } catch (err) {
      return {
        jsonrpc: "2.0",
        id,
        error: { code: -32603, message: err.message },
      };
    }
  }

  return {
    jsonrpc: "2.0",
    id,
    error: { code: -32601, message: "Unknown method" },
  };
}

module.exports = { handleMessage };
