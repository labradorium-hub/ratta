"use strict";

const http = require("http");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const dashboard = require("./dashboard");
const summaryMod = require("./summary");
const tokensMod = require("./tokens");
const scanMod = require("./scan");
const security = require("./security");
const share = require("./share");
const skills = require("./skills");
const recall = require("./recall");

// NOTE: No long-lived SSE. This transport uses request/response JSON only,
// consistent with the MCP Streamable-HTTP spec's simplified mode.

/**
 * Constant-time comparison of two strings using crypto.timingSafeEqual.
 * Returns false if lengths differ (avoids leaking length via timing).
 * @param {string} a
 * @param {string} b
 * @returns {boolean}
 */
function safeEqual(a, b) {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Read the full request body as a string.
 * @param {import("http").IncomingMessage} req
 * @returns {Promise<string>}
 */
function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

/**
 * Send a JSON response.
 * @param {import("http").ServerResponse} res
 * @param {number} status
 * @param {object} body
 */
function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Content-Length": Buffer.byteLength(payload, "utf8"),
  });
  res.end(payload);
}

function sendHtml(res, html) {
  res.writeHead(200, {
    "Content-Type": "text/html; charset=utf-8",
    "Content-Length": Buffer.byteLength(html, "utf8"),
    "Cache-Control": "no-store",
  });
  res.end(html);
}

/**
 * Create an MCP Streamable-HTTP server factory.
 * Returns { server, handler } where handler(req, res) is a pure async
 * function suitable for use in tests without socket binding.
 *
 * @param {{ handleMessage: function, token: string|null, store: object }} opts
 * @returns {{ server: import("http").Server, handler: async function }}
 */
function createServer({ handleMessage, token, store }) {
  let _icon;
  function readIcon() {
    if (_icon !== undefined) return _icon;
    try {
      _icon = fs.readFileSync(path.join(__dirname, "..", "brand", "ratta-128.png"));
    } catch {
      _icon = null;
    }
    return _icon;
  }

  /**
   * Pure async handler — no socket binding required.
   * @param {import("http").IncomingMessage} req
   * @param {import("http").ServerResponse} res
   */
  async function route(req, res) {
    const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
    const pathname = url.pathname;

    // GET /healthz — no auth required
    if (req.method === "GET" && pathname === "/healthz") {
      const s = store.status();
      sendJson(res, 200, { ok: true, traces: s.traces });
      return;
    }

    // Brand assets + a tiny landing page. Served WITHOUT auth: browsers fetch a
    // favicon automatically and never attach the bearer token, so these must be
    // reachable pre-authentication. They leak nothing (icon bytes / a status count).
    if (req.method === "GET" && (pathname === "/favicon.ico" || pathname === "/icon.png")) {
      const icon = readIcon();
      if (!icon) { sendJson(res, 404, { error: "icon not found" }); return; }
      res.writeHead(200, {
        "Content-Type": "image/png",
        "Content-Length": icon.length,
        "Cache-Control": "public, max-age=86400",
      });
      res.end(icon);
      return;
    }

    // GET / — the read-only web dashboard (beacon-style: stats + search + sessions).
    if (req.method === "GET" && pathname === "/") {
      sendHtml(res, dashboard.page());
      return;
    }

    // Dashboard JSON APIs + server-rendered session view (unauthenticated read path,
    // consistent with the LAN-trust model; the /mcp + /ingest API stays token-gated).
    if (req.method === "GET" && pathname === "/api/stats") {
      sendJson(res, 200, dashboard.stats(store));
      return;
    }
    if (req.method === "GET" && pathname === "/api/recent") {
      const harness = url.searchParams.get("harness") || undefined;
      const limit = parseInt(url.searchParams.get("limit") || "50", 10) || 50;
      sendJson(res, 200, { ok: true, harness: harness || null, recent: dashboard.recent(store, { harness, limit }) });
      return;
    }
    if (req.method === "GET" && pathname === "/api/search") {
      const q = url.searchParams.get("q") || "";
      const harness = url.searchParams.get("harness") || undefined;
      const model = url.searchParams.get("model") || undefined;
      const kind = url.searchParams.get("kind") || undefined;
      const cwd = url.searchParams.get("cwd") || undefined;
      const since = url.searchParams.get("since") || undefined;
      const until = url.searchParams.get("until") || undefined;
      const limit = parseInt(url.searchParams.get("limit") || "30", 10) || 30;
      sendJson(res, 200, dashboard.search(store, { q, harness, model, kind, cwd, since, until, limit }));
      return;
    }
    if (req.method === "GET" && pathname === "/api/summary") {
      sendJson(res, 200, { ok: true, ...summaryMod.summary(store, {
        harness: url.searchParams.get("harness") || undefined,
        since: url.searchParams.get("since") || undefined,
        until: url.searchParams.get("until") || undefined,
      }) });
      return;
    }
    if (req.method === "GET" && pathname === "/api/tokens") {
      sendJson(res, 200, { ok: true, ...tokensMod.rollup(store, { harness: url.searchParams.get("harness") || undefined }) });
      return;
    }
    if (req.method === "GET" && pathname === "/api/findings") {
      const limit = parseInt(url.searchParams.get("limit") || "200", 10) || 200;
      sendJson(res, 200, { ok: true, findings: scanMod.findings(store, {
        harness: url.searchParams.get("harness") || undefined,
        minSeverity: url.searchParams.get("min_severity") || "low",
        limit,
      }) });
      return;
    }
    if (req.method === "GET" && pathname === "/knowledge") {
      sendHtml(res, dashboard.knowledgePage(url.searchParams.get("type") || undefined));
      return;
    }
    if (req.method === "GET" && pathname === "/api/knowledge") {
      sendJson(res, 200, dashboard.knowledge(url.searchParams.get("type") || undefined));
      return;
    }
    if (req.method === "GET" && pathname.startsWith("/session/")) {
      const id = decodeURIComponent(pathname.slice("/session/".length));
      const tab = url.searchParams.get("tab") || "activity";
      const opts = { focus: url.searchParams.get("focus") || undefined, window: url.searchParams.get("window") || undefined };
      sendHtml(res, dashboard.sessionPage(store, id, tab, opts));
      return;
    }
    if (req.method === "GET" && pathname === "/api/event") {
      const session = url.searchParams.get("session") || url.searchParams.get("id") || "";
      sendJson(res, 200, dashboard.replay(store, session, url.searchParams.get("num"), url.searchParams.get("window")));
      return;
    }
    if (req.method === "GET" && pathname === "/api/spans") {
      sendJson(res, 200, dashboard.spans(store, url.searchParams.get("session") || url.searchParams.get("id") || ""));
      return;
    }

    // Share links: stable read-only session URLs at /s/<code>, minted via /api/share.
    if (req.method === "GET" && pathname.startsWith("/s/")) {
      const code = decodeURIComponent(pathname.slice("/s/".length));
      const sid = share.resolve(code);
      if (!sid) {
        res.writeHead(404, { "Content-Type": "text/html; charset=utf-8" });
        res.end('<!doctype html><meta charset="utf-8"><title>Link not found</title><body style="font:15px system-ui;background:#22151f;color:#f6e7d4;padding:40px"><h1>Link not found</h1><p>This shared link does not exist (it may have been removed).</p><a href="/" style="color:#ffb057">← Ratta</a></body>');
        return;
      }
      const tab = url.searchParams.get("tab") || "activity";
      sendHtml(res, dashboard.sessionPage(store, sid, tab, { shared: true, code }));
      return;
    }
    if (req.method === "POST" && pathname === "/api/share") {
      let body = {};
      try { body = JSON.parse((await readBody(req)) || "{}"); } catch { sendJson(res, 400, { ok: false, error: "bad json" }); return; }
      if (!body.sessionId) { sendJson(res, 400, { ok: false, error: "sessionId required" }); return; }
      const base = "http://" + (req.headers.host || "localhost");
      const s = share.create(String(body.sessionId), { label: body.label || "", base });
      sendJson(res, 200, { ok: true, ...s });
      return;
    }
    if (req.method === "GET" && pathname === "/api/shares") {
      const base = "http://" + (req.headers.host || "localhost");
      sendJson(res, 200, { ok: true, shares: share.list().map((x) => ({ ...x, url: base + "/s/" + x.code })) });
      return;
    }

    if (req.method === "GET" && pathname === "/api/security-rules") {
      const singles = security.activeRules();
      const userCount = security.userRules().length;
      const bySeverity = {}; const byCategory = {};
      for (const r of singles) { bySeverity[r.sev] = (bySeverity[r.sev] || 0) + 1; byCategory[r.category] = (byCategory[r.category] || 0) + 1; }
      for (const c of security.CORRELATIONS) { bySeverity[c.sev] = (bySeverity[c.sev] || 0) + 1; byCategory[c.category] = (byCategory[c.category] || 0) + 1; }
      sendJson(res, 200, { ok: true, count: singles.length + security.CORRELATIONS.length, singleCount: singles.length, correlationCount: security.CORRELATIONS.length, userCount, bySeverity, byCategory,
        rules: singles.map((r) => ({ rule: r.rule, kind: "single", severity: r.sev, category: r.category, owasp: r.owasp, posture: r.posture })),
        correlations: security.CORRELATIONS.map((c) => ({ rule: c.rule, kind: "correlation", severity: c.sev, category: c.category, owasp: c.owasp, explain: c.explain })) });
      return;
    }

    // Knowledge as Agent Skills: a JSON preview + a drop-in SKILL.md download.
    if (req.method === "GET" && pathname === "/api/skills") {
      const gen = skills.generate(recall.loadKnowledge());
      sendJson(res, 200, { ok: true, count: gen.count, bundle: gen.bundle.name,
        skills: gen.perCard.map((s) => ({ name: s.name, description: s.description.slice(0, 160) })) });
      return;
    }
    if (req.method === "GET" && (pathname === "/skills/SKILL.md" || pathname === "/skills/ratta-knowledge/SKILL.md")) {
      const md = skills.generate(recall.loadKnowledge()).bundle.markdown;
      res.writeHead(200, {
        "Content-Type": "text/markdown; charset=utf-8",
        "Content-Disposition": 'attachment; filename="ratta-knowledge-SKILL.md"',
        "Cache-Control": "no-store",
      });
      res.end(md);
      return;
    }

    // Auth check for all other routes (if token is configured)
    if (token) {
      const authHeader = req.headers["authorization"] || "";
      const prefix = "Bearer ";
      if (!authHeader.startsWith(prefix)) {
        sendJson(res, 401, {
          jsonrpc: "2.0",
          id: null,
          error: { code: -32001, message: "Unauthorized" },
        });
        return;
      }
      const provided = authHeader.slice(prefix.length);
      if (!safeEqual(provided, token)) {
        sendJson(res, 401, {
          jsonrpc: "2.0",
          id: null,
          error: { code: -32001, message: "Unauthorized" },
        });
        return;
      }
    }

    // POST /mcp — JSON-RPC request/response
    if (req.method === "POST" && pathname === "/mcp") {
      let body;
      try {
        body = await readBody(req);
      } catch {
        sendJson(res, 400, {
          jsonrpc: "2.0",
          id: null,
          error: { code: -32700, message: "Parse error" },
        });
        return;
      }

      let obj;
      try {
        obj = JSON.parse(body);
      } catch {
        sendJson(res, 400, {
          jsonrpc: "2.0",
          id: null,
          error: { code: -32700, message: "Parse error" },
        });
        return;
      }

      const response = handleMessage(obj);
      sendJson(res, 200, response);
      return;
    }

    // POST /ingest — accept JSON array or NDJSON of Trace objects
    if (req.method === "POST" && pathname === "/ingest") {
      let body;
      try {
        body = await readBody(req);
      } catch {
        sendJson(res, 400, { accepted: 0, rejected: 0, errors: ["Failed to read body"] });
        return;
      }

      let items;
      try {
        const parsed = JSON.parse(body);
        items = Array.isArray(parsed) ? parsed : [parsed];
      } catch {
        // Try NDJSON
        items = [];
        const lines = body.split("\n").filter((l) => l.trim() !== "");
        for (const line of lines) {
          try {
            items.push(JSON.parse(line));
          } catch {
            // skip malformed lines
          }
        }
      }

      let accepted = 0;
      let rejected = 0;
      const errors = [];

      for (const item of items) {
        if (!item || !item.harness || !item.sessionId) {
          rejected++;
          errors.push("Invalid trace: missing harness or sessionId");
          continue;
        }
        try {
          store.ingest(item);
          accepted++;
        } catch (e) {
          rejected++;
          errors.push(e.message);
        }
      }

      sendJson(res, 200, { accepted, rejected, errors });
      return;
    }

    // Fallback: unknown HTTP route. This is a transport-level 404, not a
    // JSON-RPC "method not found" (-32601); use Invalid Request (-32600).
    sendJson(res, 404, {
      jsonrpc: "2.0",
      id: null,
      error: { code: -32600, message: "Not found" },
    });
  }

  // Wrapper guarantees the promise always resolves: a synchronous throw or a
  // rejection anywhere in route() becomes a JSON-RPC error instead of an
  // unhandled rejection that would hang the test runner or crash the server.
  async function handler(req, res) {
    try {
      await route(req, res);
    } catch (e) {
      const msg = e && e.message ? e.message : String(e);
      if (!res.headersSent) {
        sendJson(res, 500, { jsonrpc: "2.0", id: null, error: { code: -32603, message: "Internal error: " + msg } });
      } else {
        try { res.end(); } catch {}
      }
    }
  }

  const server = http.createServer(handler);

  return { server, handler };
}

module.exports = { createServer };
