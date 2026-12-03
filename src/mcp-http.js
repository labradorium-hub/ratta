"use strict";

const http = require("http");
const crypto = require("crypto");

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

/**
 * Create an MCP Streamable-HTTP server factory.
 * Returns { server, handler } where handler(req, res) is a pure async
 * function suitable for use in tests without socket binding.
 *
 * @param {{ handleMessage: function, token: string|null, store: object }} opts
 * @returns {{ server: import("http").Server, handler: async function }}
 */
function createServer({ handleMessage, token, store }) {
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
