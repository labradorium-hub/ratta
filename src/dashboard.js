"use strict";
// Read-only web dashboard for the Ratta hub — modeled on agent-beacon's dashboard:
// a session browser + full-text search + a per-trace set of "lens" tabs that each
// answer one question about the SAME trace (Activity, Files, Tools/MCP, Approvals,
// Failures, Security, Tokens), plus a Knowledge browser. Served unauthenticated on
// the LAN-trust read path (the /mcp + /ingest API stays token-gated). Zero deps.
//
// Where Ratta doesn't capture a signal (per-event token usage, skills), the lens
// says so honestly — exactly as Beacon marks token_usage/findings "absent: unknown".

const recall = require("./recall");
const securityMod = require("./security");
const summaryMod = require("./summary");
const tokensMod = require("./tokens");
const scanMod = require("./scan");

function esc(s) {
  return String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;",
  }[c]));
}
function truncate(s, n) { s = String(s == null ? "" : s); return s.length > n ? s.slice(0, n) + "…" : s; }

// ---------- data ----------

function stats(store) {
  const s = store.status();
  const byHarness = {};
  for (const r of store.entries({})) byHarness[r.harness] = (byHarness[r.harness] || 0) + 1;
  return { ok: true, traces: s.traces, knowledge: s.knowledge, lastIngest: s.lastIngest,
    byHarness, harnesses: Object.keys(byHarness).sort() };
}

function recent(store, { harness, limit = 50 } = {}) {
  // Recurring signal (Beacon is_recurring analog): a workspace that keeps
  // reappearing ACROSS DAYS (>=3 distinct days) or very frequently (>=4 sessions).
  const allEntries = store.entries({});
  const cwdCount = {}; const cwdDays = {};
  for (const r of allEntries) {
    if (!r.cwd) continue;
    cwdCount[r.cwd] = (cwdCount[r.cwd] || 0) + 1;
    const day = String(r.startedAt || "").slice(0, 10);
    (cwdDays[r.cwd] = cwdDays[r.cwd] || new Set()).add(day);
  }
  const scoped = harness ? allEntries.filter((r) => r.harness === harness) : allEntries;
  return scoped.slice(0, limit).map((r) => {
    const sum = r.summary;
    const summary = typeof sum === "string" ? sum
      : (sum && typeof sum === "object" ? truncate(sum.text || sum.title || "", 200) : "");
    // Enrich: event count + first-prompt preview — prefer the stored index `agg`
    // (no file read); reconstruct the trace only if a legacy entry lacks it.
    let eventCount = r.eventCount != null ? r.eventCount : (r.agg ? r.agg.eventCount : null);
    let firstPrompt = r.agg ? (r.agg.firstPrompt || "") : "";
    if (eventCount == null || !firstPrompt) {
      try {
        const t = store.get(r.id);
        if (eventCount == null) eventCount = (t.events || []).length;
        if (!firstPrompt) { const p = (t.events || []).find((e) => e.kind === "prompt"); firstPrompt = truncate((p && p.text) || "", 160); }
      } catch { /* trace unreadable — keep index-only fields */ }
    }
    return {
      id: r.id, harness: r.harness, title: r.sourcePath || r.cwd || r.id,
      cwd: r.cwd || "", model: r.model || null, branch: r.branch || null,
      isRecurring: !!(r.cwd && (((cwdDays[r.cwd] && cwdDays[r.cwd].size) >= 3) || (cwdCount[r.cwd] || 0) >= 4)),
      eventCount, firstPrompt,
      startedAt: r.startedAt || r.ingestedAt || null, summary: summary || "",
    };
  });
}

function search(store, { q, harness, model, kind, cwd, since, until, limit = 30 } = {}) {
  let hits = !q || !String(q).trim() ? [] : recall.searchIndex(String(q), { harness, limit: 200 });
  hits = hits.map((h) => ({
    type: h.type, id: h.id, title: h.title, score: h.score,
    harness: (h.provenance && h.provenance.harness) || null,
    cwd: (h.provenance && h.provenance.cwd) || "",
    sessionId: (h.provenance && h.provenance.sessionId) || null,
  }));
  const needTrace = model || kind || since || until || cwd;
  if (needTrace) {
    const idx = {}; for (const e of store.entries({})) idx[e.id] = e;   // index map, no file reads
    hits = hits.filter((h) => {
      const e = idx[h.sessionId || h.id]; if (!e) return false;
      const st = String(e.startedAt || "");
      if (model && !String(e.model || "").toLowerCase().includes(String(model).toLowerCase())) return false;
      if (cwd && !String(e.cwd || "").toLowerCase().includes(String(cwd).toLowerCase())) return false;
      if (since && st && st < String(since)) return false;
      if (until && st && st > String(until)) return false;
      if (kind && !(e.agg && e.agg.kinds && e.agg.kinds[kind])) return false;
      return true;
    });
  }
  return { ok: true, query: q || "", harness: harness || null, model: model || null, kind: kind || null,
    since: since || null, until: until || null, hits: hits.slice(0, limit) };
}

function knowledge(type) {
  let cards = recall.loadKnowledge();
  if (type) cards = cards.filter((c) => c.type === type);
  return { ok: true, cards: cards.map((c) => ({
    id: c.id, type: c.type, title: c.title, body: c.body || "",
    tags: c.tags || [], confidence: c.confidence || null, sources: c.sources || [],
  })) };
}

// Per-trace lenses (all computed from ONE reconstructed trace, Beacon-style).
// Rules are single-sourced from src/security.js (re-exported for back-compat).
const SECURITY_RULES = securityMod.RULES; // back-compat; rules single-sourced in security.js

function lenses(store, id) {
  const trace = store.get(id);
  const ev = trace.events || [];
  const meta = { id: trace.sessionId, harness: trace.harness, cwd: trace.cwd || "",
    model: trace.model || null, startedAt: trace.startedAt, endedAt: trace.endedAt, count: ev.length };

  const files = {}, tools = {}, mcp = {}, approvals = [], failures = [];
  let security = [];
  let tokens = { present: false, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0, total: 0, cost: 0, byModel: {} };
  const MCP_RE = /^mcp__([^_]+)__(.+)$/; // Claude/DSH MCP naming: mcp__<server>__<tool>

  for (let i = 0; i < ev.length; i++) {
    const e = ev[i];
    const num = i + 1;
    const text = String(e.text || "");
    const hay = text + " " + (e.name || "");
    if (e.kind === "file" && e.name) files[e.name] = (files[e.name] || 0) + 1;
    // file edit target captured from meta too (some adapters record it there)
    if (e.meta && e.meta.file && files[e.meta.file] == null) files[e.meta.file] = 0;
    if (e.kind === "tool" || e.kind === "command") {
      const m = MCP_RE.exec(e.name || "");
      if (m) {
        const key = m[1] + " · " + m[2];
        const t = mcp[key] || (mcp[key] = { server: m[1], tool: m[2], count: 0, ok: true });
        t.count++; if (e.ok === false) t.ok = false;
      } else {
        const key = e.name || e.kind;
        const t = tools[key] || (tools[key] = { name: key, count: 0, ok: true, last: null });
        t.count++; if (e.ok === false) t.ok = false; t.last = e.ts || t.last;
      }
    }
    if (e.kind === "approval") approvals.push({ num, ts: e.ts, name: e.name || "approval", ok: e.ok, text: truncate(text, 500) });
    if (e.ok === false) failures.push({ num, kind: e.kind, name: e.name || "", ts: e.ts, text: truncate(text, 500) });
    void hay; // findings (single + correlation) computed once after the loop
    if (e.meta && e.meta.usage) {
      const u = e.meta.usage; tokens.present = true;
      const inp = u.input || 0, out = u.output || 0, cr = u.cacheRead || 0, cw = u.cacheWrite || 0, re = u.reasoning || 0;
      const tot = u.total || (inp + cr + cw + out);
      tokens.input += inp; tokens.output += out; tokens.cacheRead += cr; tokens.cacheWrite += cw; tokens.reasoning += re; tokens.total += tot;
      tokens.cost += u.cost_usd || u.cost || 0;
      const mo = e.meta.model || meta.model || "unknown";
      const b = tokens.byModel[mo] || (tokens.byModel[mo] = { input: 0, output: 0, cacheRead: 0, total: 0 });
      b.input += inp; b.output += out; b.cacheRead += cr; b.total += tot;
    }
  }
  security = securityMod.findingsForTrace(trace).map((f) => ({ num: f.num, kind: f.kind, rule: f.rule, sev: f.severity, category: f.category, owasp: f.owasp, text: truncate(f.text, 300) }));
  return {
    ok: true, meta,
    activity: ev.map((e, i) => ({ num: i + 1, kind: e.kind, role: e.role || null, name: e.name || null, ok: e.ok === undefined ? null : e.ok, ts: e.ts || null, text: String(e.text || "") })),
    files: Object.entries(files).map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count),
    tools: Object.values(tools).sort((a, b) => b.count - a.count),
    mcp: Object.values(mcp).sort((a, b) => b.count - a.count),
    approvals, failures, security, tokens,
  };
}

// ---------- shared chrome (server-side HTML) ----------

const CSS = [
  ":root{--bg:#22151f;--panel:#2d1d29;--line:#3a2833;--ink:#f6e7d4;--mut:#c9a99a;--amber:#ffb057;--rust:#e0673a;--green:#8fe3c0;--blue:#7aa2ff;--red:#ff6b6b}",
  "*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.55 system-ui,-apple-system,Segoe UI,Roboto,sans-serif}",
  "a{color:var(--amber);text-decoration:none}a:hover{text-decoration:underline}",
  "header{display:flex;align-items:center;gap:14px;padding:14px 22px;border-bottom:1px solid var(--line);background:linear-gradient(100deg,#2d1d29,#3a2320)}",
  "header img{width:40px;height:40px;border-radius:10px}header h1{font-size:18px;margin:0;font-weight:700}header .tag{color:var(--mut);font-size:12px}",
  "nav.top{display:flex;gap:18px;padding:0 22px;border-bottom:1px solid var(--line);background:#251823;font-size:14px}",
  "nav.top a{padding:12px 2px;color:var(--mut)}nav.top a.on{color:var(--amber);border-bottom:2px solid var(--amber)}",
  ".wrap{max-width:1000px;margin:0 auto;padding:22px}",
  ".chips{display:flex;flex-wrap:wrap;gap:10px;margin-bottom:18px}.chip{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:10px 14px;min-width:92px}",
  ".chip b{display:block;font-size:22px;color:var(--amber)}.chip span{font-size:12px;color:var(--mut)}",
  ".bar{display:flex;gap:8px;margin-bottom:8px;flex-wrap:wrap}.bar input,.bar select{background:var(--panel);border:1px solid var(--line);color:var(--ink);border-radius:10px;padding:10px 12px;font-size:14px}",
  ".bar input{flex:1;min-width:200px}.bar button{background:var(--rust);border:0;color:#fff;border-radius:10px;padding:10px 16px;font-weight:600;cursor:pointer}",
  "h2{font-size:13px;text-transform:uppercase;letter-spacing:.06em;color:var(--mut);margin:22px 0 10px}",
  ".item{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:12px 14px;margin-bottom:8px}.item .top{display:flex;gap:10px;align-items:baseline;flex-wrap:wrap}",
  ".badge{font-size:11px;font-weight:700;padding:2px 8px;border-radius:999px;background:#4a2a3a;color:var(--amber);letter-spacing:.03em}.badge.k{background:#24403a;color:var(--green)}",
  ".item .t{font-size:12px;color:var(--mut);margin-left:auto}.item .sum{margin-top:6px;font-size:13px;opacity:.85;word-break:break-word}.item code{font-size:12px;color:var(--mut);word-break:break-all}",
  ".empty{color:var(--mut);padding:22px;text-align:center;border:1px dashed var(--line);border-radius:12px}footer{color:var(--mut);font-size:12px;text-align:center;padding:22px;border-top:1px solid var(--line);margin-top:30px}",
  "table{width:100%;border-collapse:collapse;font-size:14px}th,td{text-align:left;padding:8px 10px;border-bottom:1px solid var(--line)}th{color:var(--mut);font-weight:600;font-size:12px;text-transform:uppercase}",
  ".tabs{display:flex;gap:6px;flex-wrap:wrap;margin:4px 0 18px}.tabs a{padding:7px 13px;border:1px solid var(--line);border-radius:999px;color:var(--mut);font-size:13px;background:var(--panel)}.tabs a.on{color:#1b1119;background:var(--amber);border-color:var(--amber);font-weight:700}",
  ".ev{border-left:3px solid var(--line);padding:8px 14px;margin:10px 0;background:var(--panel);border-radius:0 10px 10px 0}.ev .h{font-size:12px;color:var(--mut);margin-bottom:4px}.ev .h b{color:var(--ink)}",
  ".ev pre{white-space:pre-wrap;word-break:break-word;margin:0;font:13px/1.45 ui-monospace,Menlo,Consolas,monospace;max-height:360px;overflow:auto}",
  ".sev-high{color:var(--red)}.sev-medium{color:var(--amber)}.sev-low{color:var(--mut)}.ok{color:var(--green)}.no{color:var(--red)}",
].join("\n");

// Around-event replay (Beacon's getTrace-around-event): a focused ±window slice.
function replay(store, id, num, window) {
  let trace; try { trace = store.get(id); } catch { return { ok: false, error: "session not found", sessionId: id }; }
  const N = parseInt(num, 10);
  if (!Number.isFinite(N)) return { ok: false, error: "num required", sessionId: id };
  const W = Number.isFinite(parseInt(window, 10)) ? parseInt(window, 10) : 5;
  const ev = trace.events || [];
  const events = ev.map((e, i) => ({ num: i + 1, kind: e.kind, role: e.role, name: e.name, ts: e.ts, ok: e.ok, text: e.text }))
    .filter((x) => Math.abs(x.num - N) <= W);
  return { ok: true, sessionId: id, harness: trace.harness, num: N, window: W, total: ev.length, events };
}

// Span-tree timeline: reconstruct turn (prompt) spans and their child events from a
// trace — Beacon's getTrace span view, derived from events (no storage change).
function spans(store, id) {
  let trace; try { trace = store.get(id); } catch { return { ok: false, error: "session not found", sessionId: id }; }
  const ev = trace.events || [];
  const turns = []; let cur = null;
  for (let i = 0; i < ev.length; i++) {
    const e = ev[i]; const num = i + 1;
    if (e.kind === "prompt") { cur = { num, kind: "prompt", label: truncate(String(e.text || ""), 200), children: [] }; turns.push(cur); }
    else if (e.kind === "meta") { /* usage markers are not timeline nodes */ }
    else {
      if (!cur) { cur = { num, kind: "start", label: "(before first prompt)", children: [] }; turns.push(cur); }
      cur.children.push({ num, kind: e.kind, name: e.name || null, ok: e.ok === undefined ? null : e.ok, preview: truncate(String(e.text || ""), 90) });
    }
  }
  return { ok: true, sessionId: id, harness: trace.harness, model: trace.model || null, totalEvents: ev.length, turns };
}

function topnav(active) {
  const t = (href, id, label) => '<a href="' + href + '"' + (active === id ? ' class="on"' : "") + ">" + label + "</a>";
  return '<nav class="top">' + t("/", "home", "Overview") + t("/knowledge", "knowledge", "Knowledge") +
    t("/knowledge?type=error_fix", "error_fix", "Error fixes") + t("/knowledge?type=workflow", "workflow", "Workflows") + "</nav>";
}
function headerBar() {
  return '<header><img src="/icon.png" alt="Ratta"><div><h1>Ratta</h1><div class="tag">local-first memory for your AI agents</div></div></header>';
}
function doc(title, body) {
  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>' + esc(title) + '</title><link rel="icon" href="/favicon.ico"><style>' + CSS + "</style></head><body>" +
    headerBar() + body + '<footer>Ratta · read-only dashboard · /healthz · /mcp · /ingest</footer></body></html>';
}

// ---------- overview page (client JS is backtick-free, embedded safely) ----------

const SCRIPT = [
  'var $=function(s){return document.querySelector(s)};',
  'var esc=function(s){return String(s==null?"":s).replace(/[&<>"]/g,function(c){return c==="&"?"&amp;":c==="<"?"&lt;":c===">"?"&gt;":"&quot;"})};',
  'function ago(iso){if(!iso)return"";var d=(Date.now()-new Date(iso))/1000;if(d<60)return"just now";if(d<3600)return Math.floor(d/60)+"m ago";if(d<86400)return Math.floor(d/3600)+"h ago";return Math.floor(d/86400)+"d ago";}',
  'function item(it){var b=it.type==="knowledge"?"<span class=\\"badge k\\">knowledge</span>":"<span class=\\"badge\\">"+esc(it.harness||"?")+"</span>";',
  ' var href=it.type==="knowledge"?"/knowledge":(it.sessionId?("/session/"+encodeURIComponent(it.sessionId)):"#");',
  ' var bits=[];if(it.score!=null)bits.push(it.score+" match");if(it.eventCount!=null)bits.push(it.eventCount+" events");if(it.model)bits.push(esc(it.model));if(it.branch)bits.push(esc(it.branch));if(it.isRecurring)bits.push("recurring");',
  ' var t=bits.join(" · ")+((bits.length||it.startedAt)?" · ":"")+esc(ago(it.startedAt||it.ingestedAt||""));',
  ' var pv=it.firstPrompt||it.summary||"";var sm=pv?"<div class=\\"sum\\">"+esc(pv)+"</div>":"";',
  ' return "<div class=\\"item\\"><div class=\\"top\\">"+b+"<a href=\\""+href+"\\"><code>"+esc(it.title)+"</code></a><span class=\\"t\\">"+t+"</span></div>"+sm+"</div>";}',
  'function j(u){return fetch(u).then(function(r){return r.json()})}',
  'function n(x){return (x||0).toLocaleString?((x||0).toLocaleString("en-US")):(x||0)}',
  'function stats(){return j("/api/stats").then(function(s){var c="<div class=\\"chip\\"><b>"+s.traces+"</b><span>sessions</span></div><div class=\\"chip\\"><b>"+s.knowledge+"</b><span>knowledge cards</span></div>";',
  ' s.harnesses.forEach(function(h){c+="<div class=\\"chip\\"><b>"+s.byHarness[h]+"</b><span>"+esc(h)+"</span></div>"});',
  ' $("#chips").innerHTML=c;$("#harness").innerHTML="<option value=\\"\\">all harnesses</option>"+s.harnesses.map(function(h){return "<option>"+esc(h)+"</option>"}).join("");});}',
  'function recent(){var h=$("#harness").value;j("/api/recent?limit=40"+(h?"&harness="+encodeURIComponent(h):"")).then(function(r){',
  ' r.recent.forEach(function(it){it.type="trace"});$("#recent").innerHTML=r.recent.length?r.recent.map(item).join(""):"<div class=\\"empty\\">nothing captured yet</div>";});}',
  'function doSearch(){var q=$("#q").value.trim();if(!q){$("#results").innerHTML="";return;}',
  ' var ps="q="+encodeURIComponent(q);var h=$("#harness").value;if(h)ps+="&harness="+encodeURIComponent(h);',
  ' var mo=$("#model")?$("#model").value:"";if(mo)ps+="&model="+encodeURIComponent(mo);var k=$("#kind")?$("#kind").value:"";if(k)ps+="&kind="+k;',
  ' var sn=$("#since")?$("#since").value:"";if(sn)ps+="&since="+encodeURIComponent(sn);',
  ' j("/api/search?"+ps).then(function(r){$("#results").innerHTML="<h2>Results — "+r.hits.length+"</h2>"+(r.hits.length?r.hits.map(item).join(""):"<div class=\\"empty\\">no matches</div>");});}',
  'function panels(){j("/api/summary").then(function(s){var el=$("#summary");if(el&&s&&s.totals)el.innerHTML="<div class=\\"chips\\"><div class=\\"chip\\"><b>"+n(s.totals.events)+"</b><span>events</span></div><div class=\\"chip\\"><b>"+n(s.failedToolEvents)+"</b><span>failed tools</span></div><div class=\\"chip\\"><b>"+n(s.deniedApprovals)+"</b><span>denied approvals</span></div></div>";});',
  ' j("/api/tokens").then(function(t){var el=$("#tokens");if(el&&t&&t.ok){var tt=t.totals||{};var cov=(t.coverage||[]).filter(function(c){return c.reportTokens}).map(function(c){return esc(c.harness)}).join(", ")||"none";',
  '  el.innerHTML="<div class=\\"chips\\"><div class=\\"chip\\"><b>"+n(tt.input)+"</b><span>input</span></div><div class=\\"chip\\"><b>"+n(tt.cacheRead)+"</b><span>cache read</span></div><div class=\\"chip\\"><b>"+n(tt.output)+"</b><span>output</span></div><div class=\\"chip\\"><b>"+n(tt.reasoning)+"</b><span>reasoning</span></div></div><div style=\\"color:var(--mut);font-size:12px;margin-top:6px\\">tokens reported by: "+cov+"</div>";}});',
  ' j("/api/findings?limit=8").then(function(f){var el=$("#findings");if(el&&f&&f.ok)el.innerHTML=(f.findings&&f.findings.length)?f.findings.slice(0,8).map(function(x){return "<div class=\\"item\\"><div class=\\"top\\"><span class=\\"badge sev-"+esc(x.severity)+"\\">"+esc(x.severity)+"</span><span>"+esc(x.rule)+"</span><span class=\\"t\\"><a href=\\"/session/"+encodeURIComponent(x.sessionId)+"?tab=security\\">open "+esc(x.harness)+"</a></span></div></div>"}).join(""):"<div class=\\"empty\\">no findings across recent sessions</div>";});}',
  '$("#go").onclick=doSearch;$("#q").addEventListener("keydown",function(e){if(e.key==="Enter")doSearch()});',
  '$("#harness").onchange=function(){$("#results").innerHTML="";recent()};stats();recent();panels();',
].join("\n");

function page() {
  const body =
    topnav("home") +
    '<div class="wrap"><div class="chips" id="chips">loading…</div>' +
    '<div class="bar"><input id="q" placeholder="Search every session, note and knowledge card…" autocomplete="off">' +
    '<input id="model" placeholder="model contains…" style="flex:0 0 160px;min-width:140px">' +
    '<select id="kind"><option value="">any kind</option><option>prompt</option><option>response</option><option>tool</option><option>command</option><option>file</option><option>approval</option></select>' +
    '<input id="since" type="date" style="flex:0 0 auto">' +
    '<select id="harness"><option value="">all harnesses</option></select><button id="go">Search</button></div>' +
    '<div id="results"></div>' +
    '<h2>Summary</h2><div id="summary"><div class="empty">loading…</div></div>' +
    '<h2>Tokens</h2><div id="tokens"></div>' +
    '<h2>Security findings</h2><div id="findings"></div>' +
    '<h2>Recent sessions</h2><div id="recent"><div class="empty">loading…</div></div></div>' +
    '<script>' + SCRIPT + "</script>";
  return doc("Ratta — memory", body);
}

// ---------- knowledge page ----------

function knowledgePage(type) {
  const data = knowledge(type);
  const groups = {};
  for (const c of data.cards) (groups[c.type] = groups[c.type] || []).push(c);
  const types = ["workflow", "error_fix", "convention", "command", "file_hotspot", "other"];
  let nav = '<div class="tabs"><a class="' + (!type ? "on" : "") + '" href="/knowledge">all</a>' +
    types.filter((t) => groups[t]).map((t) => '<a class="' + (type === t ? "on" : "") + '" href="/knowledge?type=' + t + '">' + t.replace("_", " ") + " · " + groups[t].length + "</a>").join("") +
    '<a href="/knowledge" style="margin-left:auto">← overview</a></div>';
  let list = "";
  for (const t of (type ? [type] : Object.keys(groups))) {
    if (!groups[t]) continue;
    for (const c of groups[t]) {
      const src = c.sources && c.sources.length ? ' <span class="t">' + c.sources.length + " source" + (c.sources.length > 1 ? "s" : "") + "</span>" : "";
      list += '<div class="item"><div class="top"><span class="badge">' + esc(c.type) + "</span><b>" + esc(c.title) + "</b>" +
        (c.confidence != null ? '<span class="t">conf ' + esc(c.confidence) + "</span>" : src) + "</div>" +
        '<div class="sum">' + esc(truncate(c.body, 480)) + "</div>" +
        (c.tags && c.tags.length ? '<div class="t" style="margin-top:6px">tags: ' + esc(c.tags.join(", ")) + "</div>" : "") + "</div>";
    }
  }
  const download =
    '<div style="margin:0 0 14px"><a href="/skills/SKILL.md" style="background:var(--rust);color:#fff;border-radius:8px;padding:7px 13px;font-size:13px;text-decoration:none">⬇ Download as an Agent Skill</a>' +
    ' <span style="color:var(--mut);font-size:12px">one <code>SKILL.md</code> with all ' + data.cards.length + " cards — drop it into <code>~/.claude/skills/ratta-knowledge/</code></span></div>";
  const body = topnav(type || "knowledge") + '<div class="wrap"><h2>Knowledge cards — ' + data.cards.length + "</h2>" + download + nav +
    (list || '<div class="empty">no knowledge cards — run <code>ratta distill</code></div>') + "</div>";
  return doc("Ratta — knowledge", body);
}

// ---------- session page with lens tabs ----------

const TABS = [
  { id: "activity", label: "Activity" }, { id: "timeline", label: "Timeline" }, { id: "files", label: "Files" }, { id: "tools", label: "Tools" },
  { id: "mcp", label: "MCP" },
  { id: "approvals", label: "Approvals" }, { id: "failures", label: "Failures" }, { id: "security", label: "Security" },
  { id: "tokens", label: "Tokens" },
];

function sessionPage(store, id, tab, opts) {
  opts = opts || {};
  let L;
  try { L = lenses(store, id); }
  catch (e) { return doc("Ratta — not found", topnav("home") + '<div class="wrap"><a href="/">← all sessions</a><h1>Session not found</h1><p>' + esc(id) + "</p></div>"); }
  tab = TABS.some((t) => t.id === tab) ? tab : "activity";
  const m = L.meta;

  const tabsHtml = '<div class="tabs">' + TABS.map((t) => {
    let n = "";
    if (t.id === "files") n = L.files.length ? " · " + L.files.length : "";
    if (t.id === "tools") n = L.tools.length ? " · " + L.tools.length : "";
    if (t.id === "mcp") n = L.mcp.length ? " · " + L.mcp.length : "";
    if (t.id === "approvals") n = L.approvals.length ? " · " + L.approvals.length : "";
    if (t.id === "failures") n = L.failures.length ? " · " + L.failures.length : "";
    if (t.id === "security") n = L.security.length ? " · " + L.security.length : "";
    return '<a class="' + (tab === t.id ? "on" : "") + '" href="/session/' + encodeURIComponent(m.id) + "?tab=" + t.id + '">' + t.label + n + "</a>";
  }).join("") + "</div>";

  let content = "";
  if (tab === "activity") {
    const col = { prompt: "var(--amber)", response: "var(--green)", tool: "var(--blue)", command: "var(--blue)", file: "#c58bff", approval: "var(--amber)", error: "var(--red)" };
    const focus = opts.focus != null ? parseInt(opts.focus, 10) : null;
    const win = opts.window != null ? parseInt(opts.window, 10) : 5;
    let rows = L.activity;
    let banner = "";
    if (focus != null && Number.isFinite(focus)) {
      rows = L.activity.filter((e) => Math.abs(e.num - focus) <= win);
      banner = '<div style="font-size:13px;color:var(--mut);background:var(--panel);border:1px solid var(--line);border-radius:8px;padding:8px 12px;margin-bottom:12px">Replay around event #' + focus + " (±" + win + ") · showing " + rows.length + " of " + L.activity.length + ' · <a href="/session/' + encodeURIComponent(m.id) + '?tab=activity" style="color:var(--amber)">show all</a></div>';
    }
    content = banner + (rows.map((e) => {
      const ts = e.ts ? new Date(e.ts).toISOString().replace("T", " ").slice(0, 19) : "";
      const isFocus = focus != null && e.num === focus;
      const link = '<a href="/session/' + encodeURIComponent(m.id) + "?tab=activity&focus=" + e.num + '" title="Replay around this event" style="color:inherit;text-decoration:none">#' + e.num + "</a>";
      return '<div class="ev" style="border-color:' + (col[e.kind] || "var(--line)") + (isFocus ? ";box-shadow:0 0 0 1.5px var(--amber)" : "") + '"><div class="h"><b>' + link + " " + esc(e.kind) + "</b>" +
        (e.role ? " · " + esc(e.role) : "") + (e.name ? " · " + esc(e.name) : "") + (e.ok === false ? ' · <span class="no">FAILED</span>' : "") +
        (ts ? " · " + ts : "") + '</div><pre>' + esc(e.text || "(no text)") + "</pre></div>";
    }).join("") || '<div class="empty">no events</div>');
  } else if (tab === "timeline") {
    const S = spans(store, m.id);
    const byNum = {}; for (const a of L.activity) byNum[a.num] = a;
    content = (S.ok && S.turns.length) ? S.turns.map((tn) => {
      const head = '<div class="ev" style="border-color:var(--amber)"><div class="h"><b>#' + tn.num + " " + esc(tn.kind) + "</b></div><pre>" + esc(tn.label || "(turn)") + "</pre>";
      const kids = tn.children.map((c) => '<div style="margin:6px 0 0 18px;font-size:13px"><a href="/session/' + encodeURIComponent(m.id) + "?tab=activity&focus=" + c.num + '" style="color:var(--mut);text-decoration:none">#' + c.num + "</a> " + esc(c.kind) + (c.name ? ' · <code>' + esc(c.name) + "</code>" : "") + (c.ok === false ? ' · <span class="no">FAILED</span>' : "") + (c.preview ? ' <span style="color:var(--mut)">— ' + esc(c.preview) + "</span>" : "") + "</div>").join("");
      return head + kids + "</div>";
    }).join("") : '<div class="empty">no turns in this trace</div>';
  } else if (tab === "files") {
    content = L.files.length ? "<table><tr><th>File</th><th>Times touched</th></tr>" +
      L.files.map((f) => "<tr><td><code>" + esc(f.name) + "</code></td><td>" + f.count + "</td></tr>").join("") + "</table>"
      : '<div class="empty">no file edits recorded in this trace</div>';
  } else if (tab === "tools") {
    content = L.tools.length ? "<table><tr><th>Tool / command</th><th>Calls</th><th>Status</th></tr>" +
      L.tools.map((t) => "<tr><td><code>" + esc(t.name) + "</code></td><td>" + t.count + "</td><td class='" + (t.ok ? "ok" : "no") + "'>" + (t.ok ? "all ok" : "some failed") + "</td></tr>").join("") + "</table>"
      : '<div class="empty">no tools or commands used</div>';
  } else if (tab === "mcp") {
    content = L.mcp.length ? "<table><tr><th>Server</th><th>Tool</th><th>Calls</th><th>Status</th></tr>" +
      L.mcp.map((t) => "<tr><td>" + esc(t.server) + "</td><td><code>" + esc(t.tool) + "</code></td><td>" + t.count + "</td><td class='" + (t.ok ? "ok" : "no") + "'>" + (t.ok ? "all ok" : "some failed") + "</td></tr>").join("") + "</table>"
      : '<div class="empty">no MCP tool calls in this trace</div>';
  } else if (tab === "approvals") {
    content = L.approvals.length ? L.approvals.map((a) => '<div class="item"><div class="top"><span class="badge">approval</span><code>' + esc(a.name) + '</code><span class="t">#' + a.num + "</span></div>" +
      (a.text ? '<div class="sum">' + esc(a.text) + "</div>" : "") + "</div>").join("") : '<div class="empty">no approval prompts in this trace</div>';
  } else if (tab === "failures") {
    content = L.failures.length ? L.failures.map((f) => '<div class="item"><div class="top"><span class="badge">' + esc(f.kind) + '</span><span class="no">failed</span><span class="t">#' + f.num + " " + esc(f.name) + "</span></div>" +
      '<div class="sum">' + esc(f.text) + "</div></div>").join("") : '<div class="empty">no failures recorded</div>';
  } else if (tab === "security") {
    content = L.security.length ? "<table><tr><th>Severity</th><th>Rule</th><th>Kind</th><th>Category</th><th>OWASP-LLM</th><th>Event</th><th>Context</th></tr>" +
      L.security.map((s) => '<tr><td class="sev-' + s.sev + '">' + s.sev + "</td><td>" + esc(s.rule) + '</td><td><span style="color:' + (s.kind === "correlation" ? "var(--blue)" : "var(--mut)") + '">' + esc(s.kind) + "</td><td>" + esc(s.category || "") + '</td><td><span style="color:var(--mut)">' + esc(s.owasp || "") + '</span></td><td>#' + s.num + "</td><td><code>" + esc(truncate(s.text, 160)) + "</code></td></tr>").join("") + "</table>"
      : '<div class="empty">no risky patterns detected (heuristic scan)</div>';
  } else if (tab === "tokens") {
    const n = (x) => (x || 0).toLocaleString("en-US");
    content = L.tokens.present
      ? '<div class="chips">' +
          '<div class="chip"><b>' + n(L.tokens.input) + "</b><span>input</span></div>" +
          '<div class="chip"><b>' + n(L.tokens.cacheRead) + "</b><span>cache read</span></div>" +
          '<div class="chip"><b>' + n(L.tokens.cacheWrite) + "</b><span>cache write</span></div>" +
          '<div class="chip"><b>' + n(L.tokens.output) + "</b><span>output</span></div>" +
          (L.tokens.reasoning ? '<div class="chip"><b>' + n(L.tokens.reasoning) + "</b><span>reasoning</span></div>" : "") +
          '<div class="chip"><b>' + n(L.tokens.total) + "</b><span>total</span></div></div>" +
          '<table><tr><th>Model</th><th>Input</th><th>Cache read</th><th>Output</th><th>Total</th></tr>' +
          Object.entries(L.tokens.byModel).map(([mo, v]) => "<tr><td>" + esc(mo) + "</td><td>" + n(v.input) + "</td><td>" + n(v.cacheRead) + "</td><td>" + n(v.output) + "</td><td>" + n(v.total) + "</td></tr>").join("") +
          "</table>" + '<p class="empty" style="text-align:left;border:0;padding:12px 0">Cost is not recorded by the harness (Ratta never estimates it).</p>'
      : '<div class="empty">Token telemetry is not captured for this harness (Ratta stores prompts/responses/tools, not per-event token counts).</div>';
  }

  const banner = opts.shared
    ? '<div style="font-size:12px;color:#8fe3c0;background:#24403a;border:1px solid #2f5a4f;border-radius:8px;padding:7px 11px;margin-bottom:12px">Read-only shared view — a stable link to this session.</div>'
    : "";
  const shareBar =
    '<div style="margin:2px 0 14px">' +
    '<button id="shr" style="background:var(--rust);border:0;color:#fff;border-radius:9px;padding:6px 12px;font-size:13px;cursor:pointer">Copy share link</button>' +
    '<input id="slink" readonly style="margin-left:8px;width:360px;max-width:55%;background:var(--panel);border:1px solid var(--line);color:var(--amber);border-radius:8px;padding:6px 10px;font:13px ui-monospace,monospace" hidden></div>';
  const script =
    "<script>(function(){var id=" + JSON.stringify(m.id) + ";var sb=document.getElementById('shr');var si=document.getElementById('slink');if(!sb)return;" +
    "sb.onclick=function(){sb.textContent='…';fetch('/api/share',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({sessionId:id})})" +
    ".then(function(r){return r.json()}).then(function(j){si.value=j.url;si.hidden=false;si.focus();si.select();sb.textContent='Link ready (copied)'});};})();</script>";
  const head = '<div class="wrap">' + banner + '<a href="/">← all sessions</a>' +
    '<div style="display:flex;gap:10px;align-items:baseline;flex-wrap:wrap;margin:8px 0"><span class="badge">' + esc(m.harness) + "</span>" +
    "<b>" + esc(m.id) + "</b>" + (m.model ? '<span style="color:var(--mut);font-size:13px">· ' + esc(m.model) + "</span>" : "") +
    '<span style="color:var(--mut);font-size:12px;margin-left:auto">' + m.count + " events · " + esc(m.startedAt) + "</span></div>" +
    '<div style="color:var(--mut);font-size:13px;margin-bottom:6px">cwd <code>' + esc(m.cwd) + "</code></div>" + shareBar + tabsHtml + content + "</div>" + script;
  return doc("Ratta — " + m.harness + " · " + m.id, topnav("home") + head);
}

module.exports = { stats, recent, search, knowledge, lenses, replay, spans, page, knowledgePage, sessionPage };
