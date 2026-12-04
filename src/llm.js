"use strict";
// Minimal OpenAI-compatible chat client (Node stdlib fetch only — Ratta stays
// dependency-free). Used by `ratta distill --llm` to call a LOCAL engine
// (e.g. flash-next/Orca at :8010/v1). Optional by design: callers treat any
// throw as "fall back to heuristics", never a fatal error.

const RETRIABLE = /timeout|abort|ECONN|EAI_AGAIN|ETIMEDOUT|ENOTFOUND|EPIPE|EHOSTUNREACH|socket hang up|network|fetch failed|premature close|HTTP 5\d\d|429|408/i;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function headers(apiKey) {
  const h = { "Content-Type": "application/json" };
  if (apiKey) h["Authorization"] = "Bearer " + apiKey;
  return h;
}

// Discover served models: GET /models. {ok:false} on any failure.
async function probe(baseUrl) {
  try {
    const r = await fetch(baseUrl.replace(/\/+$/, "") + "/models", { signal: AbortSignal.timeout(6000) });
    if (!r.ok) return { ok: false, models: [] };
    const j = await r.json();
    const models = (j.data || j.models || []).map((m) => m.id || m.name || m).filter(Boolean);
    return { ok: models.length > 0, models };
  } catch { return { ok: false, models: [] }; }
}

// Resolve a concrete model id: honour `want` if served, else the first served
// model (model-agnostic). Throws if the endpoint is unreachable.
async function resolveModel(baseUrl, want) {
  const p = await probe(baseUrl);
  if (!p.ok) throw new Error("llm endpoint unreachable: " + baseUrl);
  if (want && want !== "auto") {
    if (p.models.includes(want)) return want;
    const stem = String(want).split(":")[0];
    const near = p.models.find((m) => String(m).split(":")[0] === stem);
    if (near) return near;
  }
  return p.models[0];
}

// One chat call with a bounded recovery window for RETRIABLE failures. Returns
// the assistant text content. Non-retriable errors (e.g. 4xx) throw immediately.
async function chat({ baseUrl, model, apiKey, system, user, messages, maxTokens = 1200, temperature = 0.2, timeoutMs = 600000, retries = 2, recoveryMs = 60000, logger }) {
  if (!baseUrl) throw new Error("llm: missing baseUrl");
  const msgs = [];
  if (system) msgs.push({ role: "system", content: system });
  if (Array.isArray(messages) && messages.length) msgs.push(...messages);
  else if (user) msgs.push({ role: "user", content: user });

  const body = { model: model || "auto", messages: msgs, stream: false, max_tokens: maxTokens };
  if (Number.isFinite(temperature)) body.temperature = temperature;

  const url = baseUrl.replace(/\/+$/, "") + "/chat/completions";
  const attempts = (retries == null ? 2 : retries) + 1;
  const deadline = Date.now() + (recoveryMs || 0);
  let a = 0, delay = 1000, lastErr = null;

  for (;;) {
    a++;
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(new Error("timeout")), timeoutMs || 600000);
    let retriable = false;
    try {
      const res = await fetch(url, { method: "POST", headers: headers(apiKey), body: JSON.stringify(body), signal: ac.signal });
      if (!res.ok) {
        const text = (await res.text().catch(() => "")).slice(0, 300);
        lastErr = new Error("HTTP " + res.status + ": " + text);
        retriable = res.status >= 500 || res.status === 429 || res.status === 408;
      } else {
        const j = await res.json();
        const msg = ((j.choices && j.choices[0]) || {}).message || {};
        return msg.content || msg.reasoning || "";
      }
    } catch (e) {
      lastErr = e;
      const es = String((e && e.message) || "") + " " + String((e && e.cause && (e.cause.code || e.cause.message || e.cause)) || "");
      retriable = retriable || RETRIABLE.test(es);
    } finally { clearTimeout(timer); }

    if (retriable && (a < attempts || Date.now() < deadline)) {
      if (logger) logger("llm attempt " + a + " failed (" + (lastErr && lastErr.message) + "); retrying");
      await sleep(delay); delay = Math.min(delay * 2, 30000); continue;
    }
    if (retriable) throw lastErr || new Error("llm call failed");
    throw lastErr instanceof Error ? lastErr : new Error("llm call failed");
  }
}

// Extract a JSON array/object from model text that may wrap it in prose or ```json.
function extractJson(text) {
  if (!text) return null;
  const fence = text.match(/```(?:json)?\s*([\s\S]+?)```/i);
  const cand = fence ? fence[1] : text;
  const first = cand.search(/[[{]/);
  if (first === -1) return null;
  // find the matching last closer of the same opening bracket
  const open = cand[first]; const close = open === "[" ? "]" : "}";
  const last = cand.lastIndexOf(close);
  if (last <= first) return null;
  try { return JSON.parse(cand.slice(first, last + 1)); } catch { return null; }
}

module.exports = { chat, probe, resolveModel, extractJson };
