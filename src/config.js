'use strict';
// Optional JSON config so users have ONE place for roots/hub instead of juggling
// env vars. Precedence everywhere: CLI flag > environment > config file > default.
// If no config file exists, behaviour is identical to env-only (back-compat).
//
// Search order for the config file:
//   $RATTA_CONFIG  ->  $RATTA_HOME/config.json  ->  <repo>/ratta.config.json

const fs = require("fs");
const path = require("path");
const os = require("os");

function splitList(v) {
  if (!v) return [];
  if (Array.isArray(v)) return v.filter(Boolean);
  return String(v).split(/[,:]/).map((s) => s.trim()).filter(Boolean);
}

function defaultHome() {
  return process.env.RATTA_HOME || path.join(os.homedir(), ".ratta");
}

function findFile() {
  const cands = [process.env.RATTA_CONFIG, path.join(defaultHome(), "config.json"), path.join(__dirname, "..", "ratta.config.json")];
  for (const p of cands) {
    try { if (p && fs.existsSync(p) && fs.statSync(p).isFile()) return p; } catch {}
  }
  return null;
}

function readFile(file) {
  if (!file) return {};
  try { return JSON.parse(fs.readFileSync(file, "utf8")) || {}; } catch { return {}; }
}

/**
 * Merge config file + environment into one view (env wins).
 * @returns {{file: string|null, storeHome: string, notesRoots: string[],
 *   antigravityRoots: string[], hubUrl: string|null, hubHost: string|null,
 *   hubPort: string|null, token: string|null, raw: object}}
 */
function load() {
  const file = findFile();
  const cfg = readFile(file);
  const env = process.env;
  const notes = cfg.notes || {};
  const ag = cfg.antigravity || {};
  const hub = cfg.hub || {};
  return {
    file,
    storeHome: env.RATTA_HOME || cfg.home || defaultHome(),
    notesRoots: splitList(env.RATTA_NOTES_ROOTS ?? (notes.roots ?? "")),
    antigravityRoots: splitList(env.RATTA_ANTIGRAVITY_ROOTS ?? (ag.roots ?? "")),
    hubUrl: env.RATTA_SHIP_URL ?? hub.url ?? null,
    hubHost: env.RATTA_MCP_HOST ?? hub.host ?? null,
    hubPort: env.RATTA_MCP_PORT ?? (hub.port != null ? String(hub.port) : null),
    token: env.RATTA_MCP_TOKEN ?? env.RATTA_SHIP_TOKEN ?? hub.token ?? null,
    raw: cfg,
  };
}

module.exports = { load, splitList, defaultHome, findFile };
