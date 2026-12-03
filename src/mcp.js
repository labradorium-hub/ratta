"use strict";

const { search } = require("./search");
const { distill } = require("./distill");
const { list, searchableTraces, get } = require("./store");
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
  {
    name: "ratta_get",
    description: "Fetch one captured session by id — full reconstructed trace (harness, cwd, model, timing, ordered events). Use after a search hit to read the whole session.",
    inputSchema: {
      type: "object",
      properties: { sessionId: { type: "string", description: "The session id from a search/recent hit" } },
      required: ["sessionId"],
    },
  },
  {
    name: "ratta_knowledge_context",
    description: "Return the most relevant distilled knowledge cards for a task (small, to inject as context). Ranks cards by overlap with the query.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Task/question to find relevant knowledge for" },
        type: { type: "string", description: "Optional card type filter" },
        limit: { type: "number", description: "Max cards (default 5)" },
      },
      required: ["query"],
    },
  },
];

// Tiny scorer for knowledge_context: token overlap over title+body+tags.
function rankCards(cards, query) {
  const toks = String(query || "").toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length > 2);
  return cards
    .map((c) => {
      const hay = (c.title + " " + c.body + " " + (c.tags || []).join(" ")).toLowerCase();
      let s = 0; for (const t of toks) if (hay.includes(t)) s++;
      return { c, s };
    })
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s)
    .map((x) => ({ type: x.c.type, title: x.c.title, body: x.c.body, tags: x.c.tags, confidence: x.c.confidence }));
}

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
      } else if (toolName === "ratta_get") {
        const t = get(args.sessionId);
        result = {
          harness: t.harness, sessionId: t.sessionId, cwd: t.cwd, model: t.model,
          startedAt: t.startedAt, endedAt: t.endedAt, count: (t.events || []).length,
          events: (t.events || []).map((e) => ({ kind: e.kind, role: e.role, name: e.name, ts: e.ts, ok: e.ok, text: e.text })),
        };
      } else if (toolName === "ratta_knowledge_context") {
        let cards = recall.loadKnowledge();
        if (args.type) cards = cards.filter((c) => c.type === args.type);
        const ranked = rankCards(cards, args.query);
        result = Number.isFinite(args.limit) && args.limit >= 0 ? ranked.slice(0, args.limit) : ranked.slice(0, 5);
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
