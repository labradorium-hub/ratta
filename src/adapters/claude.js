"use strict";

const fs = require("fs");
const path = require("path");
const { makeTrace } = require("../model");

/**
 * Derives cwd from a slug directory name.
 * Claude Code encodes paths by replacing / with -.
 * @param {string} slug
 * @returns {string}
 */
function slugToCwd(slug) {
  return slug.replace(/-/g, "/");
}

/**
 * Parses JSONL text into a Trace.
 * @param {string} text - JSONL content
 * @param {object} opts - {sessionId, cwd, sourcePath}
 * @returns {object} Trace
 */
function parseEvents(text, { sessionId, cwd, sourcePath }) {
  const lines = text.split("\n").filter((l) => l.trim() !== "");
  const events = [];
  let minTs = null;
  let maxTs = null;
  let startedAt = null;
  let endedAt = null;
  let model = null;

  // Track tool events by their id for tool_result matching
  const toolEventsById = new Map();

  for (const line of lines) {
    let obj;
    try {
      obj = JSON.parse(line);
    } catch {
      continue; // tolerate malformed lines
    }

    if (!obj || typeof obj !== "object") continue;

    const type = obj.type;
    const ts = obj.timestamp ? new Date(obj.timestamp).getTime() : 0;

    if (ts != null && ts !== 0) {
      if (minTs === null || ts < minTs) {
        minTs = ts;
        startedAt = obj.timestamp;
      }
      if (maxTs === null || ts > maxTs) {
        maxTs = ts;
        endedAt = obj.timestamp;
      }
    }

    if (type === "user") {
      const message = obj.message;
      if (!message) continue;

      const content = message.content;

      if (typeof content === "string") {
        events.push({ kind: "prompt", role: "user", text: content, ts });
      } else if (Array.isArray(content)) {
        for (const block of content) {
          if (block && block.type === "tool_result") {
            const toolId = block.tool_use_id;
            if (toolId && toolEventsById.has(toolId)) {
              const toolEv = toolEventsById.get(toolId);
              toolEv.ok = block.is_error === true ? false : true;
            }
          } else if (block && block.type === "text") {
            events.push({ kind: "prompt", role: "user", text: block.text, ts });
          }
        }
      }
    } else if (type === "assistant") {
      const message = obj.message;
      if (!message) continue;

      if (message.model) model = message.model;

      // Real per-message token accounting (Claude records usage inline).
      if (message.usage) {
        const u = message.usage;
        events.push({
          kind: "meta", name: "token_usage", ts, meta: {
            usage: {
              input: u.input_tokens || 0,
              output: u.output_tokens || 0,
              cacheRead: u.cache_read_input_tokens || 0,
              cacheWrite: u.cache_creation_input_tokens || 0,
              reasoning: (u.output_tokens_details && u.output_tokens_details.thinking_tokens) || 0,
            },
            model: message.model || null,
          },
        });
      }

      const content = message.content;

      if (typeof content === "string") {
        events.push({ kind: "response", role: "assistant", text: content, ts });
      } else if (Array.isArray(content)) {
        for (const block of content) {
          if (block && block.type === "text") {
            events.push({ kind: "response", role: "assistant", text: block.text, ts });
          } else if (block && block.type === "tool_use") {
            const toolEv = { kind: "tool", role: "assistant", name: block.name, ts };
            events.push(toolEv);
            if (block.id) {
              toolEventsById.set(block.id, toolEv);
            }
          }
        }
      }
    }
    // Ignore unknown types
  }

  // Defaults for required fields
  if (startedAt === null) startedAt = "1970-01-01T00:00:00.000Z";
  if (endedAt === null) endedAt = "1970-01-01T00:00:00.000Z";
  if (model === null) model = "unknown";

  return makeTrace({
    harness: "claude",
    sessionId: sessionId || "unknown",
    sourcePath: sourcePath || "unknown",
    cwd: cwd || "unknown",
    startedAt,
    endedAt,
    model,
    events,
  });
}

/**
 * Discovers Claude Code session files under homeDir/.claude/projects/
 * @param {string} homeDir
 * @returns {Array<{file: string, sessionId: string, cwd: string}>}
 */
function discover(homeDir) {
  const projectsDir = path.join(homeDir, ".claude", "projects");
  const results = [];

  let slugs;
  try {
    slugs = fs.readdirSync(projectsDir);
  } catch {
    return results;
  }

  for (const slug of slugs) {
    const slugDir = path.join(projectsDir, slug);
    let stat;
    try {
      stat = fs.statSync(slugDir);
    } catch {
      continue;
    }
    if (!stat.isDirectory()) continue;

    let files;
    try {
      files = fs.readdirSync(slugDir);
    } catch {
      continue;
    }

    const cwd = slugToCwd(slug);

    for (const file of files) {
      if (!file.endsWith(".jsonl")) continue;
      const sessionId = file.replace(/\.jsonl$/, "");
      results.push({
        file: path.join(slugDir, file),
        sessionId,
        cwd,
      });
    }
  }

  return results;
}

/**
 * Parses a single Claude Code JSONL file into a Trace.
 * @param {string} file - path to the .jsonl file
 * @returns {object} Trace
 */
function parse(file) {
  const text = fs.readFileSync(file, "utf8");
  const basename = path.basename(file, ".jsonl");
  const slug = path.basename(path.dirname(file));
  const cwd = slugToCwd(slug);

  return parseEvents(text, {
    sessionId: basename,
    cwd,
    sourcePath: file,
  });
}

/**
 * Alias for parse() — reads a session file and returns a Trace.
 * @param {string} file
 * @returns {object} Trace
 */
function parseSession(file) {
  return parse(file);
}

module.exports = { parseEvents, discover, parse, parseSession };
