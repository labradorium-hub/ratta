"use strict";
// Shared recall layer used by BOTH the CLI (`ratta search|knowledge`) and the
// MCP server, so an agent's query returns real results without the caller
// having to pass trace/knowledge payloads, and without a full multi-second
// re-read of every trace file.

const fs = require("fs");
const path = require("path");
const os = require("os");

const store = require("./store");
const { search } = require("./search");

function rattaHome() {
  return process.env.RATTA_HOME || path.join(os.homedir(), ".ratta");
}

function knowledgeDir() {
  return path.join(rattaHome(), "knowledge");
}

// Read knowledge cards from disk (small JSON files).
function loadKnowledge() {
  let files;
  try {
    files = fs.readdirSync(knowledgeDir());
  } catch {
    return [];
  }
  const cards = [];
  for (const f of files) {
    if (!f.endsWith(".json")) continue;
    try {
      cards.push(JSON.parse(fs.readFileSync(path.join(knowledgeDir(), f), "utf8")));
    } catch {
      // skip malformed card
    }
  }
  return cards;
}

/**
 * Rank traces + knowledge for a query, using the fast index-backed traces.
 * @param {string} query
 * @param {{harness?: string, limit?: number}} opts
 * @returns {Array} hits (search() output, optionally limited)
 */
function searchIndex(query, opts = {}) {
  const { harness, limit } = opts;
  const hits = search(query, {
    traces: store.searchableTraces(harness ? { harness } : {}),
    knowledge: loadKnowledge(),
  });
  if (Number.isFinite(limit) && limit >= 0) return hits.slice(0, limit);
  return hits;
}

function storedKnowledge(type) {
  const cards = loadKnowledge();
  return type ? cards.filter((c) => c.type === type) : cards;
}

module.exports = { searchIndex, loadKnowledge, storedKnowledge };
