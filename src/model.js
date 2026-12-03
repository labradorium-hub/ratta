"use strict";

const VALID_KINDS = Object.freeze([
  "prompt",
  "response",
  "tool",
  "command",
  "file",
  "approval",
  "meta",
]);

const VALID_ROLES = Object.freeze(["user", "assistant", "system"]);

/**
 * Validates and returns a Trace object.
 * @param {object} fields
 * @returns {object} Trace
 */
function makeTrace(fields) {
  if (!fields || typeof fields !== "object") {
    throw new Error("makeTrace requires an object");
  }

  const required = ["harness", "sessionId", "sourcePath", "cwd", "startedAt", "endedAt", "model"];
  for (const key of required) {
    if (fields[key] === undefined || fields[key] === null) {
      throw new Error(`makeTrace: missing required field "${key}"`);
    }
  }

  const events = Array.isArray(fields.events) ? fields.events : [];

  const validatedEvents = events.map((ev, i) => {
    if (!ev || typeof ev !== "object") {
      throw new Error(`makeTrace: event at index ${i} is not an object`);
    }
    if (!VALID_KINDS.includes(ev.kind)) {
      throw new Error(
        `makeTrace: event at index ${i} has invalid kind "${ev.kind}". Must be one of: ${VALID_KINDS.join(", ")}`
      );
    }
    if (ev.role !== undefined && !VALID_ROLES.includes(ev.role)) {
      throw new Error(
        `makeTrace: event at index ${i} has invalid role "${ev.role}". Must be one of: ${VALID_ROLES.join(", ")}`
      );
    }
    if (ev.ts === null || ev.ts === undefined) {
      throw new Error(
        `makeTrace: event at index ${i} has invalid ts (must be a finite number, got ${ev.ts === null ? "null" : "undefined"})`
      );
    }
    return Object.freeze({
      kind: ev.kind,
      role: ev.role || undefined,
      name: ev.name || undefined,
      text: ev.text || undefined,
      ok: ev.ok !== undefined ? ev.ok : undefined,
      ts: ev.ts,
      meta: ev.meta !== undefined ? ev.meta : undefined,
    });
  });

  return Object.freeze({
    harness: fields.harness,
    sessionId: fields.sessionId,
    sourcePath: fields.sourcePath,
    cwd: fields.cwd,
    startedAt: fields.startedAt,
    endedAt: fields.endedAt,
    model: fields.model,
    events: Object.freeze(validatedEvents),
  });
}

/**
 * Sorts events by ts ascending, then by original index (seq) for stability.
 * @param {Array} events
 * @returns {Array} new sorted array
 */
function sortEvents(events) {
  const indexed = events.map((ev, seq) => ({ ev, seq }));
  indexed.sort((a, b) => {
    const tsA = a.ev.ts != null ? a.ev.ts : 0;
    const tsB = b.ev.ts != null ? b.ev.ts : 0;
    if (tsA < tsB) return -1;
    if (tsA > tsB) return 1;
    return a.seq - b.seq;
  });
  return indexed.map((x) => x.ev);
}

/**
 * Summarises a Trace into counts, toolNames, commands, files, and anyError.
 * @param {object} trace
 * @returns {object} summary
 */
function summarise(trace) {
  if (!trace || !Array.isArray(trace.events)) {
    throw new Error("summarise requires a Trace with an events array");
  }

  const sorted = sortEvents(trace.events);

  const counts = {
    prompt: 0,
    response: 0,
    tool: 0,
    command: 0,
    file: 0,
    approval: 0,
    meta: 0,
  };

  const toolNames = [];
  const commands = [];
  const files = [];
  let anyError = false;

  for (const ev of sorted) {
    if (counts.hasOwnProperty(ev.kind)) {
      counts[ev.kind]++;
    }

    if (ev.kind === "tool" && ev.name) {
      toolNames.push(ev.name);
    }

    if (ev.kind === "command" && ev.text) {
      commands.push(ev.text);
    }

    if (ev.kind === "file" && ev.name) {
      files.push(ev.name);
    }

    if (ev.ok === false) {
      anyError = true;
    }
  }

  return { counts, toolNames, commands, files, anyError };
}

module.exports = { makeTrace, summarise, sortEvents, VALID_KINDS };
