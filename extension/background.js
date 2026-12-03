// Normalizes the extracted conversation into a Ratta Trace and POSTs to the hub
// /ingest. Keep the event/trace shape in sync with src/webchat.js (the pure,
// unit-tested reference). No build step; MV3 service worker.
const DEFAULTS = { hubUrl: "http://127.0.0.1:8791", token: "" };
const HARNESS = { claude: "claude-web", chatgpt: "chatgpt-web" };

function toTrace({ site, sessionId, url, messages }) {
  const harness = HARNESS[site] || HARNESS.claude;
  const base = Date.now();
  const events = (messages || []).map((m, i) => ({
    kind: m.role === "user" ? "prompt" : "response",
    role: m.role === "user" ? "user" : "assistant",
    text: String(m.content || ""),
    ts: (typeof m.ts === "number" && isFinite(m.ts)) ? m.ts : (m.ts ? (Date.parse(m.ts) || base + i * 1000) : base + i * 1000),
    meta: { site, url: url || undefined },
  }));
  const times = events.map((e) => e.ts).filter((t) => isFinite(t));
  const start = times.length ? Math.min(...times) : base;
  const end = times.length ? Math.max(...times) : base;
  return {
    harness, sessionId: sessionId || "web", sourcePath: url || `web:${site}`,
    cwd: "unknown", startedAt: new Date(start).toISOString(), endedAt: new Date(end).toISOString(),
    model: "unknown", events,
  };
}

async function ingest(trace) {
  const cfg = await chrome.storage.sync.get(Object.keys(DEFAULTS));
  const hub = cfg.hubUrl || DEFAULTS.hubUrl;
  const token = cfg.token || "";
  const headers = { "content-type": "application/json" };
  if (token) headers["authorization"] = "Bearer " + token;
  const res = await fetch(hub.replace(/\/+$/, "") + "/ingest", { method: "POST", headers, body: JSON.stringify([trace]) });
  return { status: res.status, body: await res.text().catch(() => "") };
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg && msg.type === "ratta:capture") {
    const trace = toTrace(msg.payload);
    if (!trace.events.length) { sendResponse({ skipped: true }); return; }
    ingest(trace)
      .then((r) => sendResponse({ ok: r.status >= 200 && r.status < 300, status: r.status, raw: r.body.slice(0, 200) }))
      .catch((e) => sendResponse({ ok: false, error: String(e) }));
    return true; // async
  }
});
