"use strict";
// Shared normalized identity for knowledge cards, so a re-phrased lesson maps to the
// same key across distill merges + approvals. Not a semantic model — a cheap, stable
// de-dup: lowercase, strip punctuation, drop stop words, collapse, truncate.

const STOP = new Set(["the", "a", "an", "of", "to", "in", "on", "for", "and", "or", "is", "are",
  "when", "that", "this", "with", "by", "as", "at", "be", "it", "from", "into", "use", "using"]);

function normKey(card) {
  return String((card && card.title) || "")
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, " ")
    .split(/\s+/)
    .filter((w) => w && !STOP.has(w))
    .join(" ")
    .slice(0, 80);
}

module.exports = { normKey };
