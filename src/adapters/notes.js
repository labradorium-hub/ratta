"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { makeTrace } = require("../model");

/**
 * Recursively walk a directory collecting .md files, skipping node_modules and .git.
 * @param {string} dir
 * @returns {string[]} absolute paths
 */
function walkDir(dir) {
  const results = [];
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return results;
  }

  for (const entry of entries) {
    if (entry.name === "node_modules" || entry.name === ".git") continue;
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkDir(fullPath));
    } else if (entry.isFile() && entry.name.endsWith(".md")) {
      results.push(path.resolve(fullPath));
    }
  }

  return results;
}

/**
 * Discover .md files under each root directory recursively.
 * @param {string[]} roots - array of root directory paths
 * @returns {string[]} array of absolute file paths
 */
function discover(roots) {
  const results = [];
  if (!Array.isArray(roots)) return results;
  for (const root of roots) {
    results.push(...walkDir(root));
  }
  return results;
}

/**
 * Parse minimal YAML frontmatter from markdown text.
 * Frontmatter is between leading --- lines: key:value pairs, tags: list.
 * @param {string} text
 * @returns {{meta: object, body: string}}
 */
function parseFrontmatter(text) {
  const lines = text.split("\n");
  const meta = {};

  if (lines[0] && lines[0].trim() === "---") {
    let endIdx = -1;
    for (let i = 1; i < lines.length; i++) {
      if (lines[i].trim() === "---") {
        endIdx = i;
        break;
      }
    }
    if (endIdx > 0) {
      for (let i = 1; i < endIdx; i++) {
        const line = lines[i];
        const colonIdx = line.indexOf(":");
        if (colonIdx === -1) continue;
        const key = line.slice(0, colonIdx).trim();
        const value = line.slice(colonIdx + 1).trim();

        if (key === "tags") {
          if (value.startsWith("[") && value.endsWith("]")) {
            meta[key] = value.slice(1, -1).split(",").map((s) => s.trim()).filter(Boolean);
          } else if (value) {
            meta[key] = value.split(",").map((s) => s.trim()).filter(Boolean);
          } else {
            meta[key] = [];
          }
        } else {
          meta[key] = value;
        }
      }
      return { meta, body: lines.slice(endIdx + 1).join("\n") };
    }
  }

  return { meta, body: text };
}

/**
 * Split body by top-level #/## headings into sections.
 * @param {string} body
 * @returns {Array<{heading: string, level: number, content: string}>}
 */
function splitSections(body) {
  const lines = body.split("\n");
  const sections = [];
  let current = null;

  for (const line of lines) {
    const match = line.match(/^(#{1,2})\s+(.+)$/);
    if (match) {
      if (current) {
        sections.push(current);
      }
      current = {
        heading: match[2].trim(),
        level: match[1].length,
        content: "",
      };
    } else if (current) {
      current.content += (current.content ? "\n" : "") + line;
    }
  }

  if (current) {
    sections.push(current);
  }

  return sections;
}

/**
 * Parse markdown text into a canonical Trace (harness: 'notes').
 * @param {string} text - markdown content
 * @param {{sessionId: string, sourcePath: string, cwd?: string, startedAt?: string, endedAt?: string}} opts
 * @returns {object} Trace
 */
function parseEvents(text, { sessionId, sourcePath, cwd, startedAt, endedAt }) {
  const { meta: frontmatter, body } = parseFrontmatter(text);
  const title = frontmatter.title || "";
  const tags = Array.isArray(frontmatter.tags) ? frontmatter.tags : [];

  const events = [];

  // Leading meta event
  events.push({
    kind: "meta",
    role: "system",
    text: title,
    ts: 0,
    meta: { title, tags },
  });

  // Split body into sections by #/## headings
  const sections = splitSections(body);
  for (const section of sections) {
    events.push({
      kind: "prompt",
      role: "user",
      text: section.content,
      ts: 0,
      meta: { heading: section.heading, level: section.level },
    });
  }

  return makeTrace({
    harness: "notes",
    sessionId: sessionId || "unknown",
    sourcePath: sourcePath || "unknown",
    cwd: cwd || "unknown",
    startedAt: startedAt || "1970-01-01T00:00:00.000Z",
    endedAt: endedAt || "1970-01-01T00:00:00.000Z",
    model: "unknown",
    events,
  });
}

/**
 * Parse a single .md file into a Trace. Never throws — returns null on error.
 * @param {string} filePath
 * @returns {object|null} Trace or null
 */
function parseFile(filePath) {
  try {
    const text = fs.readFileSync(filePath, "utf8");
    const stat = fs.statSync(filePath);
    const mtime = stat.mtime.toISOString();
    const cwd = path.dirname(filePath);
    const sessionId = crypto
      .createHash("sha256")
      .update(filePath)
      .digest("hex")
      .slice(0, 16);

    return parseEvents(text, {
      sessionId,
      sourcePath: filePath,
      cwd,
      startedAt: mtime,
      endedAt: mtime,
    });
  } catch {
    return null;
  }
}

/**
 * Alias for parseFile() — reads a session file and returns a Trace.
 * @param {string} filePath
 * @returns {object|null} Trace or null
 */
function parseSession(filePath) {
  return parseFile(filePath);
}

module.exports = { discover, parseEvents, parseFile, parseSession };
