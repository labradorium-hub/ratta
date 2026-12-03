#!/usr/bin/env node
"use strict";

const { handleMessage } = require("../src/mcp");
const readline = require("readline");

const args = process.argv.slice(2);

if (args.includes("--http")) {
  const { createServer } = require("../src/mcp-http");
  const store = require("../src/store");

  let port = 8790;
  let host = "127.0.0.1";
  let token = process.env.RATTA_MCP_TOKEN || null;

  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--port" && i + 1 < args.length) {
      port = parseInt(args[i + 1], 10);
      i++;
    } else if (args[i] === "--host" && i + 1 < args.length) {
      host = args[i + 1];
      i++;
    } else if (args[i] === "--token" && i + 1 < args.length) {
      token = args[i + 1];
      i++;
    }
  }

  const { server } = createServer({ handleMessage, token, store });
  server.listen(port, host, () => {
    const addr = server.address();
    console.log(`MCP HTTP server listening on http://${addr.address}:${addr.port}`);
  });
} else {
  const rl = readline.createInterface({ input: process.stdin });

  rl.on("line", (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;

    let obj;
    try {
      obj = JSON.parse(trimmed);
    } catch {
      return;
    }

    const response = handleMessage(obj);
    process.stdout.write(JSON.stringify(response) + "\n");
  });
}
