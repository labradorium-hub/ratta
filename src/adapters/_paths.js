'use strict';
// Standard, per-OS locations where each supported harness writes its session
// history. Used for out-of-the-box discovery (so `ratta ingest <harness>` works
// with no flags) and by `ratta init` to detect what's installed.
// Overridable via flags, env (RATTA_*_ROOTS) or ratta.config.json.

const os = require("os");
const path = require("path");

function home() {
  return process.env.RATTA_HOME_PARENT || os.homedir();
}

// Returns { harness: [candidateRootsThatMayExist] }
function standardPaths(h) {
  const H = home();
  const p = (...x) => path.join(H, ...x);
  switch (h) {
    case "dsh":
      return [p(".dsh", "sessions")];
    case "claude":
      return [p(".claude", "projects")];
    case "codex":
      return [p(".codex", "sessions")];
    case "antigravity":
      return [p(".gemini", "antigravity", "brain")];
    case "cursor":
      // agent-transcript JSONL lives under ~/.cursor/projects (all OSes)
      return [p(".cursor", "projects")];
    case "opencode": {
      // OpenCode keeps everything in one SQLite DB under XDG data home
      const dataHome = process.env.XDG_DATA_HOME || path.join(H, ".local", "share");
      return [path.join(dataHome, "opencode", "opencode.db")];
    }
    case "claude-web":
    case "chatgpt":
      return []; // browser-extension capture; no standard on-disk root
    default:
      return [];
  }
}

const HARNESS_LABELS = {
  dsh: "DSH (DeepSeek Harness)",
  claude: "Claude Code",
  codex: "Codex CLI",
  antigravity: "Antigravity",
  cursor: "Cursor",
  opencode: "OpenCode (SQLite store)",
  notes: "Markdown notes / knowledge folders (any .md tree you point it at)",
};

function detect() {
  const fs = require("fs");
  const found = [];
  for (const h of ["dsh", "claude", "codex", "antigravity", "cursor", "opencode"]) {
    for (const r of standardPaths(h)) {
      try { if (r && fs.existsSync(r)) { found.push({ harness: h, root: r }); break; } } catch {}
    }
  }
  return found;
}

module.exports = { standardPaths, detect, HARNESS_LABELS, home };
