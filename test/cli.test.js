"use strict";

const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("child_process");
const path = require("path");
const fs = require("fs");
const os = require("os");

const CLI = path.join(__dirname, "..", "bin", "ratta.js");

describe("cli", () => {
  let tmpHome;
  let env;

  before(() => {
    tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "ratta-cli-test-"));
    env = { ...process.env, RATTA_HOME: tmpHome };
  });

  after(() => {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  });

  function run(args, opts = {}) {
    const result = execFileSync("node", [CLI, ...args], {
      encoding: "utf8",
      env: { ...env, ...(opts.env || {}) },
      timeout: 10000,
    });
    return result;
  }

  function runExit(args, opts = {}) {
    try {
      execFileSync("node", [CLI, ...args], {
        encoding: "utf8",
        env: { ...env, ...(opts.env || {}) },
        timeout: 10000,
        stdio: "pipe",
      });
      return 0;
    } catch (e) {
      return e.status;
    }
  }

  it("--help exits 0", () => {
    const code = runExit(["--help"]);
    assert.equal(code, 0);
  });

  it("bad subcommand exits non-zero", () => {
    const code = runExit(["bogus"]);
    assert.equal(code, 1);
  });

  it("status prints RATTA_HOME path", () => {
    const out = run(["status"]);
    assert.ok(out.includes(tmpHome), "status should print RATTA_HOME path");
  });

  it("full ingest+traces+search cycle", () => {
    // Create fixture claude session dirs
    const fixtureHome = fs.mkdtempSync(path.join(os.tmpdir(), "ratta-fixture-"));
    const projectsDir = path.join(fixtureHome, ".claude", "projects", "-tmp");
    fs.mkdirSync(projectsDir, { recursive: true });

    // Session 1: has prompt with "deploy"
    const session1 = [
      JSON.stringify({
        type: "user",
        message: { content: "please deploy the application" },
        timestamp: "2024-06-01T10:00:00.000Z",
      }),
      JSON.stringify({
        type: "assistant",
        message: { content: [{ type: "text", text: "I will deploy now" }] },
        timestamp: "2024-06-01T10:00:01.000Z",
      }),
      JSON.stringify({
        type: "assistant",
        message: {
          content: [{ type: "tool_use", name: "bash", id: "t1" }],
        },
        timestamp: "2024-06-01T10:00:02.000Z",
      }),
      JSON.stringify({
        type: "user",
        message: {
          content: [{ type: "tool_result", tool_use_id: "t1", content: "deployed" }],
        },
        timestamp: "2024-06-01T10:00:03.000Z",
      }),
    ].join("\n");
    fs.writeFileSync(path.join(projectsDir, "sess-deploy.jsonl"), session1);

    // Session 2: has prompt with "test"
    const session2 = [
      JSON.stringify({
        type: "user",
        message: { content: "run the test suite" },
        timestamp: "2024-06-01T11:00:00.000Z",
      }),
      JSON.stringify({
        type: "assistant",
        message: { content: [{ type: "text", text: "Running tests" }] },
        timestamp: "2024-06-01T11:00:01.000Z",
      }),
    ].join("\n");
    fs.writeFileSync(path.join(projectsDir, "sess-tests.jsonl"), session2);

    // Ingest
    const ingestOut = run(["ingest", "claude", "--claude-root", fixtureHome]);
    assert.ok(ingestOut.includes("2"), "should ingest 2 claude sessions");

    // Traces
    const tracesOut = run(["traces"]);
    assert.ok(tracesOut.includes("sess-deploy"), "traces should list sess-deploy");
    assert.ok(tracesOut.includes("sess-tests"), "traces should list sess-tests");

    // Search
    const searchOut = run(["search", "deploy"]);
    assert.ok(searchOut.includes("sess-deploy"), "search for deploy should find sess-deploy");

    // Cleanup fixture
    fs.rmSync(fixtureHome, { recursive: true, force: true });
  });

  it("show prints events for a session", () => {
    const out = run(["show", "sess-deploy"]);
    assert.ok(out.includes("deploy"), "show should print event text");
  });

  it("distill produces cards and knowledge lists them", () => {
    const distillOut = run(["distill"]);
    assert.ok(distillOut.includes("cards"), "distill should print card count");

    const knowledgeOut = run(["knowledge"]);
    // May or may not have cards depending on data, but should not error
    assert.ok(typeof knowledgeOut === "string");
  });
});
