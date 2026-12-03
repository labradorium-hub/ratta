'use strict';
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { makeTrace } = require('../model');

/**
 * Approximate cwd recovery from a DSH directory slug. Only a fallback — the
 * session's own `session` event carries the real cwd, which parse() prefers.
 * DSH writes `/`-separated paths as slugs like `--home-raja--`.
 */
function slugToCwd(slug) {
  return slug.replace(/--/g, '/');
}

function toISO(ms) {
  const n = Number(ms);
  return Number.isFinite(n) ? new Date(n).toISOString() : null;
}

// Iterate a DSH "content" field which is either an array or an object keyed by
// numeric indices (the harness serialises arrays that way on the wire).
function blocks(content) {
  if (Array.isArray(content)) return content;
  if (content && typeof content === 'object') return Object.values(content);
  return [];
}

/**
 * Parse JSONL text (a decompressed DSH session.v3 stream) into a canonical
 * Trace. Pure — no fs or zstd. The real event shape is
 *   {"type":"tool/call","seq":N,"time":<epoch ms>,"data":{...}}
 * Canonical events: {kind, role?, name?, text?, ok?, ts:<epoch ms>, meta?}.
 * @param {string} text
 * @param {{sessionId: string, cwd: string, sourcePath: string}} opts
 * @returns {object} Trace
 */
function parseEvents(text, { sessionId, cwd, sourcePath } = {}) {
  const events = [];
  let model = null;
  let minTs = null;
  let maxTs = null;
  let sess = { id: null, cwd: null, createdAt: null };

  const toolByCallId = new Map();
  const cmdById = new Map();
  const approvalById = new Map();

  const track = (t) => {
    const n = Number(t);
    if (!Number.isFinite(n)) return;
    if (minTs === null || n < minTs) minTs = n;
    if (maxTs === null || n > maxTs) maxTs = n;
  };

  for (const line of String(text).split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    let obj;
    try {
      obj = JSON.parse(trimmed);
    } catch {
      continue; // tolerate malformed lines, never throw
    }
    if (!obj || typeof obj !== 'object') continue;

    const type = obj.type;
    const data = obj.data || {};
    const ts = Number.isFinite(Number(obj.time)) ? Number(obj.time) : 0;
    if (ts !== 0) track(ts);

    switch (type) {
      case 'session':
        sess = { id: obj.id || null, cwd: obj.cwd || null, createdAt: obj.createdAt };
        break;

      case 'model/selection':
        if (data.model) model = data.model;
        break;

      case 'user/message': {
        const role = data.role === 'assistant' ? 'assistant' : 'user';
        for (const b of blocks(data.content)) {
          if (b && b.type === 'text' && b.text) {
            events.push({ kind: 'prompt', role, text: b.text, ts });
          }
        }
        break;
      }

      case 'assistant/message': {
        const msg = data.message || {};
        if (!model && msg.source && msg.source.model) model = msg.source.model;
        for (const b of blocks(msg.content)) {
          // Only surface the visible answer; keep reasoning out of the corpus.
          if (b && b.type === 'text' && b.text) {
            events.push({ kind: 'response', role: 'assistant', text: b.text, ts });
          }
        }
        if (data.usage) {
          const uu = data.usage;
          events.push({
            kind: 'meta', name: 'token_usage', ts, meta: {
              usage: {
                input: uu.inputTokens || 0,
                output: uu.outputTokens || 0,
                cacheRead: uu.cacheReadTokens || uu.cache_read_tokens || 0,
                total: uu.totalTokens || (uu.inputTokens || 0) + (uu.outputTokens || 0),
              },
              model: data.model || (msg.source && msg.source.model) || null,
            },
          });
        }
        break;
      }

      case 'tool/call': {
        const callId = data.callId || null;
        const ev = {
          kind: 'tool',
          role: 'assistant',
          name: data.name || '',
          ok: null,
          ts,
          meta: { callId, arguments: data.arguments },
        };
        events.push(ev);
        if (callId) toolByCallId.set(callId, ev);
        break;
      }

      case 'tool/result': {
        const msg = data.message || {};
        const callId = (msg.source && msg.source.callId) || data.callId || null;
        let isError = false;
        for (const b of blocks(msg.content)) {
          if (b && b.type === 'tool-result') isError = b.isError === true;
        }
        const target = callId && toolByCallId.get(callId);
        if (target) {
          target.ok = !isError;
        } else {
          events.push({ kind: 'tool', role: 'assistant', name: data.name || '', ok: !isError, ts, meta: { callId } });
        }
        break;
      }

      case 'command/run': {
        const commandId = data.commandId || null;
        const ev = {
          kind: 'command',
          name: data.name || undefined,
          text: data.args != null ? String(data.args) : (data.command != null ? String(data.command) : ''),
          ok: null,
          ts,
          meta: { commandId },
        };
        events.push(ev);
        if (commandId) cmdById.set(commandId, ev);
        break;
      }

      case 'command/done': {
        const commandId = data.commandId || null;
        const ok = data.kind !== 'error';
        const target = commandId && cmdById.get(commandId);
        if (target) {
          target.ok = ok;
          if (target.meta) target.meta.resultText = data.text;
        }
        break;
      }

      case 'approval/asked': {
        const id = data.id || null;
        const ev = {
          kind: 'approval',
          name: data.toolName || undefined,
          text: data.reason || '',
          ok: null,
          ts,
          meta: { id },
        };
        events.push(ev);
        if (id) approvalById.set(id, ev);
        break;
      }

      case 'approval/decided': {
        const id = data.id || null;
        const target = id && approvalById.get(id);
        const outcome = String(data.outcome || data.decision || '');
        const ok = /allow|approve|yes|true/i.test(outcome);
        if (target) {
          target.ok = ok;
          if (target.meta) target.meta.outcome = data.outcome;
        }
        break;
      }

      default:
        break; // ignore turn/step/compaction/todo/etc.
    }
  }

  const startedAtMs = sess.createdAt != null ? Number(sess.createdAt) : minTs;
  const endedAtMs = maxTs;

  return makeTrace({
    harness: 'dsh',
    sessionId: sessionId || (sess.id ? String(sess.id).replace(/^session-/, '') : 'unknown'),
    sourcePath: sourcePath || 'unknown',
    cwd: sess.cwd || cwd || 'unknown',
    startedAt: toISO(startedAtMs) || '1970-01-01T00:00:00.000Z',
    endedAt: toISO(endedAtMs) || '1970-01-01T00:00:00.000Z',
    model: model || 'unknown',
    events,
  });
}

/**
 * Discover DSH session files under homeDir:
 *   <homeDir>/.dsh/sessions/<slug>/session-<uuid>/session.v3.jsonl.zstd
 * @param {string} homeDir
 * @returns {Array<{file: string, sessionId: string, cwd: string}>}
 */
function discover(homeDir) {
  const sessionsDir = path.join(homeDir, '.dsh', 'sessions');
  const results = [];

  let slugs;
  try {
    slugs = fs.readdirSync(sessionsDir);
  } catch {
    return results;
  }

  for (const slug of slugs) {
    const slugDir = path.join(sessionsDir, slug);
    let sessionDirs;
    try {
      sessionDirs = fs.readdirSync(slugDir);
    } catch {
      continue;
    }

    const slugCwd = slugToCwd(slug);

    for (const sessionDir of sessionDirs) {
      if (!sessionDir.startsWith('session-')) continue;
      const sessionId = sessionDir.slice('session-'.length);
      const file = path.join(slugDir, sessionDir, 'session.v3.jsonl.zstd');
      try {
        fs.statSync(file);
        results.push({ file, sessionId, cwd: slugCwd });
      } catch {
        continue;
      }
    }
  }

  return results;
}

/**
 * Parse a zstd-compressed DSH session file into a Trace (shells zstd -dc).
 * @param {string} file
 * @returns {object} Trace
 */
function parse(file) {
  const text = execSync(`zstd -dc ${JSON.stringify(file)}`, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  // Derive fallback sessionId/cwd from the path; the session event overrides cwd.
  const parsed = path.parse(file);
  const sessionDir = path.basename(parsed.dir);
  const slug = path.basename(path.dirname(parsed.dir));
  const sessionId = sessionDir.startsWith('session-') ? sessionDir.slice('session-'.length) : sessionDir;
  return parseEvents(text, { sessionId, cwd: slugToCwd(slug), sourcePath: file });
}

/**
 * Alias for parse() — reads a session file and returns a Trace.
 * @param {string} file
 * @returns {object} Trace
 */
function parseSession(file) {
  return parse(file);
}

module.exports = { parseEvents, discover, parse, parseSession, slugToCwd };
