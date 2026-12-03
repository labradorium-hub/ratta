"use strict";
// Read-only share links: a stable, non-enumerable slug -> sessionId map, stored in
// ~/.ratta/shares.json. The hub serves /s/<code> as a read-only session view, and the
// dashboard / CLI mint links. LAN-trust model (no auth), matching the read path.

const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");

function rattaHome() {
  return process.env.RATTA_HOME || path.join(os.homedir(), ".ratta");
}
function file() {
  return path.join(rattaHome(), "shares.json");
}

function read() {
  try { return JSON.parse(fs.readFileSync(file(), "utf8")) || {}; }
  catch { return {}; }
}
function write(map) {
  fs.mkdirSync(rattaHome(), { recursive: true });
  const tmp = file() + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(map, null, 2));
  fs.renameSync(tmp, file());
}

function newCode() {
  // 10 chars url-safe base64 -> ~60 bits entropy; collision-retried by caller.
  return crypto.randomBytes(8).toString("base64url").slice(0, 10);
}

/** Create (or reuse) a share slug for a sessionId. Idempotent per sessionId. */
function create(sessionId, { label = "", base = "" } = {}) {
  if (!sessionId) throw new Error("share.create requires a sessionId");
  const map = read();
  for (const code of Object.keys(map)) {
    if (map[code].sessionId === sessionId) return { code, reused: true, ...map[code], url: urlFor(code, base) };
  }
  let code = newCode();
  while (map[code]) code = newCode();
  const rec = { sessionId, label: String(label).slice(0, 120), createdAt: new Date().toISOString() };
  map[code] = rec;
  write(map);
  return { code, reused: false, ...rec, url: urlFor(code, base) };
}

function resolve(code) {
  const rec = read()[code];
  return rec ? rec.sessionId : null;
}
function get(code) {
  return read()[code] || null;
}
function list() {
  const map = read();
  return Object.entries(map)
    .map(([code, r]) => ({ code, ...r }))
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
}
function remove(code) {
  const map = read();
  if (!map[code]) return false;
  delete map[code];
  write(map);
  return true;
}

function urlFor(code, base) {
  const b = base || process.env.RATTA_SHARE_BASE || "";
  return (b ? b.replace(/\/+$/, "") : "") + "/s/" + code;
}

module.exports = { create, resolve, get, list, remove, urlFor, rattaHome, file };
