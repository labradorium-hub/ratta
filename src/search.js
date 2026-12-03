"use strict";

/**
 * Tokenise a query string into lowercase words.
 * @param {string} query
 * @returns {string[]}
 */
function tokenise(query) {
  return query.toLowerCase().split(/\s+/).filter((t) => t.length > 0);
}

/**
 * Count how many tokens appear as substrings in the given text.
 * @param {string[]} tokens
 * @param {string} text
 * @returns {number}
 */
function countMatches(tokens, text) {
  if (!text) return 0;
  const lower = text.toLowerCase();
  let count = 0;
  for (const token of tokens) {
    if (lower.includes(token)) {
      count++;
    }
  }
  return count;
}

/**
 * Score a trace against query tokens by counting matches in
 * event text, tool names, commands, and file paths.
 * @param {string[]} tokens
 * @param {object} trace
 * @returns {number}
 */
function scoreTrace(tokens, trace) {
  let score = 0;
  const events = Array.isArray(trace.events) ? trace.events : [];

  for (const ev of events) {
    if (ev.text) score += countMatches(tokens, ev.text);
    if (ev.name) score += countMatches(tokens, ev.name);
  }

  return score;
}

/**
 * Score a knowledge card against query tokens by counting matches
 * in title, body, and tags.
 * @param {string[]} tokens
 * @param {object} card
 * @returns {number}
 */
function scoreKnowledge(tokens, card) {
  let score = 0;
  if (card.title) score += countMatches(tokens, card.title);
  if (card.body) score += countMatches(tokens, card.body);
  if (Array.isArray(card.tags)) {
    for (const tag of card.tags) {
      score += countMatches(tokens, tag);
    }
  }
  return score;
}

/**
 * Search traces and knowledge cards by tokenised substring scoring.
 * Returns ranked hits sorted descending by score, zero-score filtered out.
 * @param {string} query
 * @param {{traces?: Array, knowledge?: Array}} opts
 * @returns {Array<{type: 'trace'|'knowledge', id: string, title: string, score: number, provenance: {sessionId: string, harness: string, cwd: string}}>}
 */
function search(query, { traces = [], knowledge = [] } = {}) {
  const tokens = tokenise(query);
  if (tokens.length === 0) return [];

  const hits = [];

  for (const trace of traces) {
    const score = scoreTrace(tokens, trace);
    if (score > 0) {
      hits.push({
        type: "trace",
        id: trace.sessionId,
        title: trace.sourcePath || trace.sessionId,
        score,
        provenance: {
          sessionId: trace.sessionId,
          harness: trace.harness,
          cwd: trace.cwd,
        },
      });
    }
  }

  for (const card of knowledge) {
    const score = scoreKnowledge(tokens, card);
    if (score > 0) {
      hits.push({
        type: "knowledge",
        id: card.id,
        title: card.title,
        score,
        provenance: {
          sessionId: card.sessionId || null,
          harness: card.harness || null,
          cwd: card.cwd || null,
        },
      });
    }
  }

  hits.sort((a, b) => b.score - a.score);
  return hits;
}

module.exports = { search };
