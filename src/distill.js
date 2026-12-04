"use strict";

/**
 * Distill heuristic knowledge cards from an array of traces.
 * Pure and deterministic: same input always produces same output.
 *
 * @param {Array} traces - Array of Trace objects (with sessionId, events, startedAt, etc.)
 * @returns {Array} KnowledgeCard[]
 */
function distill(traces) {
  if (!Array.isArray(traces)) {
    throw new Error("distill: traces must be an array");
  }

  // Sort traces by startedAt for deterministic temporal ordering
  const sorted = [...traces].sort((a, b) => {
    const aTs = a.startedAt || "";
    const bTs = b.startedAt || "";
    if (aTs < bTs) return -1;
    if (aTs > bTs) return 1;
    // Tie-break by sessionId for full determinism
    return (a.sessionId || "") < (b.sessionId || "") ? -1 : 1;
  });

  const cards = [];

  cards.push(...extractErrorFixes(sorted));
  cards.push(...extractWorkflows(sorted));
  cards.push(...extractFileHotspots(sorted));
  cards.push(...extractConventions(sorted));

  // Sort cards deterministically by type then title
  cards.sort((a, b) => {
    if (a.type < b.type) return -1;
    if (a.type > b.type) return 1;
    if (a.title < b.title) return -1;
    if (a.title > b.title) return 1;
    return 0;
  });

  // Assign deterministic IDs + provenance method.
  cards.forEach((card, i) => {
    card.id = `card-${String(i).padStart(4, "0")}`;
    if (!card.method) card.method = "heuristic";
  });

  return cards;
}

/**
 * Heuristic 2: tool/command error followed by later success on same tool -> error_fix card.
 * Looks across traces in temporal order.
 */
function extractErrorFixes(traces) {
  const cards = [];

  // Collect all tool events across traces with their trace index and temporal position
  const toolEvents = [];
  for (let ti = 0; ti < traces.length; ti++) {
    const trace = traces[ti];
    const events = Array.isArray(trace.events) ? trace.events : [];
    for (let ei = 0; ei < events.length; ei++) {
      const ev = events[ei];
      if (ev.kind === "tool" && ev.name) {
        toolEvents.push({
          toolName: ev.name,
          ok: ev.ok,
          traceIndex: ti,
          eventIndex: ei,
          sessionId: trace.sessionId,
          text: ev.text || null,
        });
      }
    }
  }

  // Group by tool name
  const byTool = new Map();
  for (const te of toolEvents) {
    if (!byTool.has(te.toolName)) {
      byTool.set(te.toolName, []);
    }
    byTool.get(te.toolName).push(te);
  }

  // For each tool, find error-then-success patterns
  for (const [toolName, events] of byTool) {
    // events are already in temporal order (traces sorted, events within trace in order)
    for (let i = 0; i < events.length; i++) {
      if (events[i].ok !== false) continue;
      // Found a failure, look for a later success on same tool
      for (let j = i + 1; j < events.length; j++) {
        if (events[j].ok === true) {
          const failingTrace = traces[events[i].traceIndex];
          const succeedingTrace = traces[events[j].traceIndex];
          const sources = [];
          if (!sources.includes(failingTrace.sessionId)) {
            sources.push(failingTrace.sessionId);
          }
          if (!sources.includes(succeedingTrace.sessionId)) {
            sources.push(succeedingTrace.sessionId);
          }

          const createdAt = succeedingTrace.startedAt || failingTrace.startedAt || "";

          cards.push({
            id: "",
            type: "error_fix",
            title: `${toolName}: error resolved by later success`,
            body: `Tool "${toolName}" failed in session ${failingTrace.sessionId} and succeeded in session ${succeedingTrace.sessionId}.`,
            tags: ["error", "fix", toolName],
            sources,
            confidence: computeConfidence(sources.length, traces.length),
            createdAt,
          });
          break; // Only one error_fix card per failure-success pair per tool
        }
      }
    }
  }

  // Deduplicate: keep only unique (toolName, failingSession, succeedingSession) combos
  const seen = new Set();
  const deduped = [];
  for (const card of cards) {
    const key = card.body;
    if (!seen.has(key)) {
      seen.add(key);
      deduped.push(card);
    }
  }

  return deduped;
}

/**
 * Heuristic 1: repeated command sequences across traces -> workflow card.
 */
function extractWorkflows(traces) {
  const cards = [];

  // Extract command lists per trace
  const commandLists = [];
  for (const trace of traces) {
    const events = Array.isArray(trace.events) ? trace.events : [];
    const commands = [];
    for (const ev of events) {
      if (ev.kind === "command" && ev.text) {
        commands.push(ev.text);
      }
    }
    commandLists.push({ sessionId: trace.sessionId, commands, startedAt: trace.startedAt });
  }

  // Find contiguous subsequences of length >= 2 that appear in 2+ traces
  const seqMap = new Map(); // key: JSON of subsequence, value: Set of sessionIds

  for (const { sessionId, commands } of commandLists) {
    if (commands.length < 2) continue;
    // Generate contiguous subsequences of length 2..min(commands.length, 10)
    const maxLen = Math.min(commands.length, 10);
    for (let len = 2; len <= maxLen; len++) {
      for (let start = 0; start <= commands.length - len; start++) {
        const subseq = commands.slice(start, start + len);
        const key = JSON.stringify(subseq);
        if (!seqMap.has(key)) {
          seqMap.set(key, new Set());
        }
        seqMap.get(key).add(sessionId);
      }
    }
  }

  // Only keep sequences appearing in 2+ traces
  const repeated = [];
  for (const [key, sessionIds] of seqMap) {
    if (sessionIds.size >= 2) {
      repeated.push({ subseq: JSON.parse(key), sessionIds: [...sessionIds].sort() });
    }
  }

  // Remove subsequences that are contained in longer repeated sequences
  // Sort by length descending, keep longest first
  repeated.sort((a, b) => {
    if (b.subseq.length !== a.subseq.length) return b.subseq.length - a.subseq.length;
    // Tie-break lexicographically for determinism
    const aKey = JSON.stringify(a.subseq);
    const bKey = JSON.stringify(b.subseq);
    return aKey < bKey ? -1 : aKey > bKey ? 1 : 0;
  });

  const kept = [];
  for (const item of repeated) {
    // Check if this subsequence is a contiguous subsequence of an already-kept longer one
    let isSub = false;
    for (const k of kept) {
      if (k.sessionIds.length >= item.sessionIds.length && isSubsequence(item.subseq, k.subseq)) {
        isSub = true;
        break;
      }
    }
    if (!isSub) {
      kept.push(item);
    }
  }

  for (const { subseq, sessionIds } of kept) {
    // Find the latest startedAt among source traces
    let createdAt = "";
    for (const trace of traces) {
      if (sessionIds.includes(trace.sessionId)) {
        if (trace.startedAt > createdAt) {
          createdAt = trace.startedAt;
        }
      }
    }

    cards.push({
      id: "",
      type: "workflow",
      title: `Repeated command sequence: ${subseq.join(" -> ")}`,
      body: `The command sequence [${subseq.map(c => `"${c}"`).join(", ")}] was executed in ${sessionIds.length} sessions.`,
      tags: ["workflow", ...subseq.slice(0, 3)],
      sources: sessionIds,
      confidence: computeConfidence(sessionIds.length, traces.length),
      createdAt,
    });
  }

  return cards;
}

/**
 * Check if `sub` is a contiguous subsequence of `arr`.
 */
function isSubsequence(sub, arr) {
  if (sub.length > arr.length) return false;
  for (let i = 0; i <= arr.length - sub.length; i++) {
    let match = true;
    for (let j = 0; j < sub.length; j++) {
      if (arr[i + j] !== sub[j]) {
        match = false;
        break;
      }
    }
    if (match) return true;
  }
  return false;
}

/**
 * Heuristic 3: most-touched files across traces -> file_hotspot.
 */
function extractFileHotspots(traces) {
  const cards = [];

  // Count file events by name across traces
  const fileMap = new Map(); // fileName -> Set of sessionIds

  for (const trace of traces) {
    const events = Array.isArray(trace.events) ? trace.events : [];
    for (const ev of events) {
      if (ev.kind === "file" && ev.name) {
        if (!fileMap.has(ev.name)) {
          fileMap.set(ev.name, new Set());
        }
        fileMap.get(ev.name).add(trace.sessionId);
      }
    }
  }

  // Find files touched in 2+ traces
  const hotspots = [];
  for (const [fileName, sessionIds] of fileMap) {
    if (sessionIds.size >= 2) {
      hotspots.push({ fileName, sessionIds: [...sessionIds].sort() });
    }
  }

  // Sort by number of sessions descending, then by name for determinism
  hotspots.sort((a, b) => {
    if (b.sessionIds.length !== a.sessionIds.length) return b.sessionIds.length - a.sessionIds.length;
    return a.fileName < b.fileName ? -1 : a.fileName > b.fileName ? 1 : 0;
  });

  for (const { fileName, sessionIds } of hotspots) {
    let createdAt = "";
    for (const trace of traces) {
      if (sessionIds.includes(trace.sessionId)) {
        if (trace.startedAt > createdAt) {
          createdAt = trace.startedAt;
        }
      }
    }

    cards.push({
      id: "",
      type: "file_hotspot",
      title: `File hotspot: ${fileName}`,
      body: `File "${fileName}" was touched in ${sessionIds.length} sessions.`,
      tags: ["file", "hotspot", fileName],
      sources: sessionIds,
      confidence: computeConfidence(sessionIds.length, traces.length),
      createdAt,
    });
  }

  return cards;
}

/**
 * Heuristic 4: frequent tool-name usage -> convention.
 */
function extractConventions(traces) {
  const cards = [];

  // Count tool usage by name across traces
  const toolMap = new Map(); // toolName -> Set of sessionIds

  for (const trace of traces) {
    const events = Array.isArray(trace.events) ? trace.events : [];
    for (const ev of events) {
      if (ev.kind === "tool" && ev.name) {
        if (!toolMap.has(ev.name)) {
          toolMap.set(ev.name, new Set());
        }
        toolMap.get(ev.name).add(trace.sessionId);
      }
    }
  }

  // Find tools used in 2+ traces
  const conventions = [];
  for (const [toolName, sessionIds] of toolMap) {
    if (sessionIds.size >= 2) {
      conventions.push({ toolName, sessionIds: [...sessionIds].sort() });
    }
  }

  // Sort by usage count descending, then by name for determinism
  conventions.sort((a, b) => {
    if (b.sessionIds.length !== a.sessionIds.length) return b.sessionIds.length - a.sessionIds.length;
    return a.toolName < b.toolName ? -1 : a.toolName > b.toolName ? 1 : 0;
  });

  for (const { toolName, sessionIds } of conventions) {
    let createdAt = "";
    for (const trace of traces) {
      if (sessionIds.includes(trace.sessionId)) {
        if (trace.startedAt > createdAt) {
          createdAt = trace.startedAt;
        }
      }
    }

    cards.push({
      id: "",
      type: "convention",
      title: `Convention: tool "${toolName}" used across sessions`,
      body: `Tool "${toolName}" was used in ${sessionIds.length} sessions, indicating a convention.`,
      tags: ["convention", "tool", toolName],
      sources: sessionIds,
      confidence: computeConfidence(sessionIds.length, traces.length),
      createdAt,
    });
  }

  return cards;
}

/**
 * Compute confidence score based on how many traces support the card.
 * Deterministic: based purely on input counts.
 */
function computeConfidence(supportCount, totalTraces) {
  if (totalTraces === 0) return 0;
  // Scale: 1 trace -> 0.3, 2 traces -> 0.6, 3+ -> 0.8, 5+ -> 0.9
  if (supportCount >= 5) return 0.9;
  if (supportCount >= 3) return 0.8;
  if (supportCount >= 2) return 0.6;
  return 0.3;
}

module.exports = { distill };
