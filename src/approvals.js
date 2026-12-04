"use strict";
// Knowledge-card review/approval state (Beacon's candidate -> approved flow), kept
// OUT OF BAND in ~/.ratta/approvals.json so it SURVIVES re-distill (which rewrites
// the card files wholesale). Keyed by normalized title; status is applied back onto
// cards at distill time. Zero deps.

const fs = require("fs");
const os = require("os");
const path = require("path");

function rattaHome() { return process.env.RATTA_HOME || path.join(os.homedir(), ".ratta"); }
function file() { return path.join(rattaHome(), "approvals.json"); }
function key(card) { return String((card && card.title) || "").toLowerCase().replace(/\s+/g, " ").trim(); }

function read() { try { return JSON.parse(fs.readFileSync(file(), "utf8")) || {}; } catch { return {}; } }
function write(map) { fs.mkdirSync(rattaHome(), { recursive: true }); const tmp = file() + ".tmp"; fs.writeFileSync(tmp, JSON.stringify(map, null, 2)); fs.renameSync(tmp, file()); }

// Default status: established heuristics are trusted; LLM output is a candidate
// until reviewed. An explicit approval (or rejection) overrides both.
function defaultStatus(card) { return card && card.method === "llm" ? "candidate" : "approved"; }
function statusFor(card) { const s = read()[key(card)]; return s || defaultStatus(card); }

function set(card, status) { const m = read(); m[key(card)] = status; write(m); return status; }
function get(card) { return read()[key(card)] || null; }
function list() { return read(); }

// Apply approval state onto a list of cards (mutates a copy) + drop rejected ones
// when `dropRejected`.
function apply(cards, { dropRejected = false } = {}) {
  return cards
    .map((c) => ({ ...c, status: statusFor(c) }))
    .filter((c) => !(dropRejected && c.status === "rejected"));
}

module.exports = { key, read, write, statusFor, defaultStatus, set, get, list, apply, file, rattaHome };
