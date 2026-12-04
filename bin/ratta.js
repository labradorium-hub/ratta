#!/usr/bin/env node
"use strict";

const path = require("path");
const fs = require("fs");
const os = require("os");
const http = require("http");
const https = require("https");

const store = require("../src/store");
const recall = require("../src/recall");
const { search } = require("../src/search");
const { distill } = require("../src/distill");
const dshAdapter = require("../src/adapters/dsh");
const claudeAdapter = require("../src/adapters/claude");
const notesAdapter = require("../src/adapters/notes");
const antigravityAdapter = require("../src/adapters/antigravity");
const codexAdapter = require("../src/adapters/codex");
const cursorAdapter = require("../src/adapters/cursor");
const opencodeAdapter = require("../src/adapters/opencode");
const config = require("../src/config");
const share = require("../src/share");
const { normKey } = require("../src/keys");
const paths = require("../src/adapters/_paths");
const install = require("../src/install");
const webchat = require("../src/webchat");
const skills = require("../src/skills");
const { spawnSync } = require("child_process");

function rattaHome() {
  return process.env.RATTA_HOME || path.join(os.homedir(), ".ratta");
}

function knowledgeDir() {
  return path.join(rattaHome(), "knowledge");
}

function indexPath() {
  return path.join(rattaHome(), "index.json");
}

function readIndex() {
  try {
    return JSON.parse(fs.readFileSync(indexPath(), "utf8"));
  } catch {
    return {};
  }
}

// Reconstruct every stored trace from the index (skipping unreadable ones).
function loadTraces(opts = {}) {
  const index = readIndex();
  let ids = Object.keys(index);
  if (opts.harness) ids = ids.filter((id) => index[id].harness === opts.harness);
  if (opts.limit) ids.sort((a, b) => String(index[b].startedAt || "").localeCompare(String(index[a].startedAt || "")));
  if (opts.limit) ids = ids.slice(0, opts.limit);
  const traces = [];
  for (const sessionId of ids) {
    try {
      traces.push(store.get(sessionId));
    } catch {
      // skip
    }
  }
  return traces;
}

function loadKnowledge() {
  let files;
  try {
    files = fs.readdirSync(knowledgeDir());
  } catch {
    return [];
  }
  const cards = [];
  for (const f of files) {
    if (!f.endsWith(".json")) continue;
    try {
      cards.push(JSON.parse(fs.readFileSync(path.join(knowledgeDir(), f), "utf8")));
    } catch {
      // skip
    }
  }
  return cards;
}

function parseFlags(args) {
  const flags = {};
  const positional = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i].startsWith("--")) {
      const key = args[i].slice(2);
      let value;
      if (i + 1 < args.length && !args[i + 1].startsWith("--")) {
        value = args[i + 1];
        i++;
      } else {
        value = true;
      }
      // Only --notes-root is genuinely repeatable. For every other flag,
      // last-wins (avoid turning e.g. --to/--token into an array if a user
      // accidentally passes it twice).
      if ((key === "notes-root" || key === "antigravity-root") && key in flags) {
        flags[key] = Array.isArray(flags[key]) ? [...flags[key], value] : [flags[key], value];
      } else {
        flags[key] = value;
      }
    } else {
      positional.push(args[i]);
    }
  }
  return { flags, positional };
}

function normalizeNotesRoots(value) {
  if (!value) return [];
  const parts = Array.isArray(value) ? value : [value];
  const roots = [];
  for (const p of parts) {
    // accept both comma (--notes-root) and colon (RATTA_NOTES_ROOTS) separators;
    // Unix paths contain neither.
    for (const s of String(p).split(/[,:]/)) {
      const trimmed = s.trim();
      if (trimmed) roots.push(trimmed);
    }
  }
  return roots;
}

function help() {
  console.log(`Ratta — local-first, cross-harness memory for AI coding agents.

Usage: ratta <command> [options]

Commands:
  ingest [dsh|claude|notes|antigravity|codex|cursor|opencode|webchat|all] [--dsh-root <home>] [--claude-root <home>] [--notes-root <dir>] [--antigravity-root <dir>] [--codex-root <home>] [--opencode-root <db-or-dir>] [--from <file>] [--home <home>] [--refresh]
  ship [dsh|claude|all] --to <url> [--token <t>] [--dsh-root <home>] [--claude-root <home>]
  init [--force]
  install --client <claude|dsh|codex|cursor|generic> [--http|--stdio] [--url H] [--token T] [--apply]
  share <sessionId> [--label L] [--base URL]    # read-only share link  |  shares  |  unshare <code>
  skills [export|install|plugin|list] [--out DIR] [--dest DIR] [--per-card] [--approved-only] [--type T] [--min-confidence C]
  traces [--harness <name>] [--limit <n>]
  show <sessionId>
  search <query>
  distill [--harness N] [--llm [--llm-url URL] [--llm-model M] [--llm-limit N | --all-traces] [--only-llm] [--full]]
  security list    # show all active rules (built-in + user in ~/.ratta/security-rules)
  knowledge [--type <workflow|error_fix|command|convention|file_hotspot>]
  knowledge candidates | approve <id|--all> | reject <id>     # review LLM-graded cards
  status

Data is read-only on harness dirs (~/.dsh, ~/.claude); all writes go under
RATTA_HOME (default ~/.ratta). Register the recall MCP server with
'node bin/ratta-mcp.js'.`);
}

function cmdIngest(args) {
  const { flags, positional } = parseFlags(args);
  const target = positional[0] || "all";

  if (!["dsh", "claude", "notes", "antigravity", "codex", "cursor", "opencode", "webchat", "all"].includes(target)) {
    console.error(`Unknown ingest target: ${target}. Use dsh, claude, notes, antigravity, codex, cursor, webchat, or all.`);
    process.exit(1);
  }

  const homeDir = flags.home || os.homedir();
  const dshRoot = flags["dsh-root"] || homeDir;
  const claudeRoot = flags["claude-root"] || homeDir;
  const refresh = !!flags.refresh;
  const istate = require("../src/ingest-state");
  const state = istate.read();
  let skipped = 0;
  const skipIfUnchanged = (src) => { if (refresh) return false; if (istate.shouldSkip(state, src)) { skipped++; return true; } return false; };

  // Collect NEW/changed traces, then write the index ONCE (store.ingestMany) — O(n),
  // and sources whose mtime+size match the ledger are skipped (no re-parse).
  const pending = [];
  const marked = [];
  const take = (src, tr) => { pending.push(tr); marked.push(src); };
  let dshCount = 0;
  let claudeCount = 0;
  let notesCount = 0;
  const errors = [];

  if (target === "dsh" || target === "all") {
    for (const s of dshAdapter.discover(dshRoot)) {
      if (skipIfUnchanged(s.file)) continue;
      try { take(s.file, dshAdapter.parse(s.file)); dshCount++; }
      catch (e) { errors.push(`dsh ${s.sessionId}: ${e.message}`); }
    }
  }

  if (target === "claude" || target === "all") {
    for (const s of claudeAdapter.discover(claudeRoot)) {
      if (skipIfUnchanged(s.file)) continue;
      try { take(s.file, claudeAdapter.parse(s.file)); claudeCount++; }
      catch (e) { errors.push(`claude ${s.sessionId}: ${e.message}`); }
    }
  }

  if (target === "notes" || target === "all") {
    // --notes-root wins if given (repeatable / comma-separated); otherwise fall
    // back to the RATTA_NOTES_ROOTS env for BOTH `notes` and `all`.
    let notesRoots = normalizeNotesRoots(flags["notes-root"]);
    if (notesRoots.length === 0) notesRoots = config.load().notesRoots;
    if (notesRoots.length > 0) {
      for (const file of notesAdapter.discover(notesRoots)) {
        if (skipIfUnchanged(file)) continue;
        try { const trace = notesAdapter.parseFile(file); if (trace) { take(file, trace); notesCount++; } }
        catch (e) { errors.push(`notes ${file}: ${e.message}`); }
      }
    }
  }

  let agCount = 0;
  if (target === "antigravity" || target === "all") {
    let agRoots = normalizeNotesRoots(flags["antigravity-root"]);
    if (agRoots.length === 0) agRoots = config.load().antigravityRoots;
    if (agRoots.length > 0) {
      for (const s of antigravityAdapter.discover(agRoots)) {
        const src = s.dir || s.file;
        if (skipIfUnchanged(src)) continue;
        try { take(src, antigravityAdapter.parseSession(s.dir)); agCount++; }
        catch (e) { errors.push(`antigravity ${s.sessionId}: ${e.message}`); }
      }
    }
  }

  let codexCount = 0;
  if (target === "codex" || target === "all") {
    for (const s of codexAdapter.discover(flags["codex-root"] ? [flags["codex-root"]] : null)) {
      if (skipIfUnchanged(s.file)) continue;
      try { const tr = codexAdapter.parseSession(s.file); if (tr) { take(s.file, tr); codexCount++; } }
      catch (e) { errors.push(`codex ${s.sessionId}: ${e.message}`); }
    }
  }

  let cursorCount = 0;
  if (target === "all" || target === "cursor") {
    for (const s of cursorAdapter.discover(flags["cursor-root"] ? [flags["cursor-root"]] : null)) {
      if (skipIfUnchanged(s.file)) continue;
      try { const tr = cursorAdapter.parseSession(s.file, { sessionId: s.sessionId }); if (tr) { take(s.file, tr); cursorCount++; } }
      catch (e) { errors.push(`cursor ${s.sessionId}: ${e.message}`); }
    }
  }

  let ocCount = 0;
  if (target === "opencode" || target === "all") {
    const ocRoots = normalizeNotesRoots(flags["opencode-root"]);
    for (const s of opencodeAdapter.discover(ocRoots.length ? ocRoots : null)) {
      if (skipIfUnchanged(s.db)) continue;
      try { take(s.db, opencodeAdapter.parse(s.db, s.sessionId)); ocCount++; }
      catch (e) { errors.push(`opencode ${s.sessionId}: ${e.message}`); }
    }
  }

  let webCount = 0;
  if (target === "webchat") {
    const from = flags.from || flags.file;
    if (!from) { console.error("webchat ingest needs --from <file.json> (array of {site,sessionId,messages,...})"); process.exit(1); }
    let arr; try { arr = JSON.parse(fs.readFileSync(from, "utf8")); } catch (e) { console.error(`webchat: cannot read ${from}: ${e.message}`); process.exit(1); }
    if (!Array.isArray(arr)) arr = [arr];
    for (const item of arr) {
      try { pending.push(webchat.normalizeMessages(item.messages || [], item)); webCount++; }
      catch (e) { errors.push(`webchat ${item.sessionId || "?"}: ${e.message}`); }
    }
  }

  try {
    store.ingestMany(pending);
    for (const src of marked) istate.mark(state, src); // only record after a successful write
    istate.write(state);
  }
  catch (e) { console.error(`ingest: index write failed: ${e.message}`); process.exit(1); }

  console.log(`Ingested: ${dshCount} dsh, ${claudeCount} claude, ${notesCount} notes, ${agCount} antigravity, ${codexCount} codex, ${cursorCount} cursor, ${ocCount} opencode, ${webCount} webchat (skipped ${errors.length} errors, ${skipped} unchanged)`);
  for (const err of errors.slice(0, 5)) console.error(`  - ${err}`);
}

function shareBase(flags) {
  if (flags && flags.base) return String(flags.base).replace(/\/+$/, "");
  if (process.env.RATTA_SHARE_BASE) return process.env.RATTA_SHARE_BASE.replace(/\/+$/, "");
  const cfg = config.load();
  if (cfg.hubUrl) return String(cfg.hubUrl).replace(/\/+$/, "");
  return "http://" + (cfg.hubHost || "127.0.0.1") + ":" + (Number(cfg.hubPort) || 8791);
}

function cmdShare(args) {
  const { flags, positional } = parseFlags(args);
  if (flags.list || args[0] === "list") {
    const base = shareBase(flags);
    const rows = share.list();
    if (!rows.length) return console.log("no shares yet");
    for (const s of rows) console.log("  " + s.code + "  " + s.sessionId + "  " + (s.label || "") + "  " + base + "/s/" + s.code);
    return;
  }
  const base = shareBase(flags);
  const sid = positional[0];
  if (!sid) { console.error("Usage: ratta share <sessionId> [--label L] [--base URL]\n       ratta shares   |   ratta unshare <code>"); process.exit(1); }
  const s = share.create(sid, { label: flags.label || "", base });
  console.log((s.reused ? "existing" : "new") + " share link:\n  " + s.url + "\n  (code " + s.code + ")");
}

function cmdUnshare(args) {
  const code = args[0];
  if (!code) { console.error("Usage: ratta unshare <code>"); process.exit(1); }
  console.log(share.remove(code) ? "unshared " + code : "no share " + code);
}

function cmdSecurity(args) {
  const sec = require("../src/security");
  const sub = (args && args[0]) || "list";
  if (sub !== "list") { console.error("Usage: ratta security list"); process.exit(1); }
  const user = sec.userRules();
  console.log(`Security rules — ${sec.RULES.length} built-in single-event + ${user.length} user + ${sec.CORRELATIONS.length} correlation`);
  console.log(`  user dir: ${sec.userDir()}  (drop <name>.json: {"rule","severity","category","owasp","re"})`);
  console.log("\nSINGLE-EVENT (" + sec.activeRules().length + "):");
  for (const r of sec.activeRules()) console.log(`  [${r.sev}] ${r.rule}  ${r.category} · ${r.owasp}${user.includes(r) ? "  (user)" : ""}`);
  console.log("\nCORRELATION (" + sec.CORRELATIONS.length + "):");
  for (const c of sec.CORRELATIONS) console.log(`  [${c.sev}] ${c.rule}  ${c.category} · ${c.owasp}`);
}

function cmdSkills(args) {
  const { flags, positional } = parseFlags(args);
  const sub = positional[0] || "export";
  let cards = recall.loadKnowledge();
  if (flags["approved-only"]) cards = cards.filter((c) => (c.status || "approved") === "approved");
  const gen = skills.generate(cards, {
    type: flags.type, minConfidence: parseFloat(flags["min-confidence"] || flags.confidence || "0") || 0,
  });
  if (gen.count === 0) { console.error("no knowledge cards to export (run `ratta distill` first)."); return; }

  if (sub === "list") {
    console.log(`Ratta can export ${gen.count} knowledge cards as Agent Skills.`);
    console.log("  bundle  → " + gen.bundle.folder);
    gen.perCard.slice(0, 10).forEach((s) => console.log("  skill   → " + s.folder));
    if (gen.perCard.length > 10) console.log("  … and " + (gen.perCard.length - 10) + " more");
    console.log("\nWrite them:  ratta skills export [--out DIR] [--per-card] [--type T] [--min-confidence C]");
    return;
  }
  if (sub === "install") {
    const roots = flags.dest ? [flags.dest] : [path.join(os.homedir(), ".claude", "skills"), path.join(os.homedir(), ".agents", "skills")];
    const b = gen.bundle;
    const written = [];
    for (const root of roots) {
      const dir = path.join(root, b.name);
      fs.mkdirSync(dir, { recursive: true });
      const f = path.join(dir, "SKILL.md");
      if (fs.existsSync(f) && fs.readFileSync(f, "utf8") !== b.markdown) fs.copyFileSync(f, f + ".bak-" + Date.now());
      fs.writeFileSync(f, b.markdown);
      written.push(f);
    }
    console.log("installed skill → " + written.join("\n               "));
    return;
  }
  if (sub === "plugin") {
    const dest = flags.out || "ratta-plugin";
    const pb = skills.pluginBundle(cards);
    let n = 0;
    for (const rel of Object.keys(pb.files)) {
      const p = path.join(dest, rel);
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, pb.files[rel]);
      n++;
    }
    console.log("wrote plugin bundle (" + n + " files) → " + path.resolve(dest));
    return;
  }
  if (sub !== "export") { console.error("Usage: ratta skills [export|install|plugin|list] [--out DIR] [--dest DIR] [--per-card] [--type T] [--min-confidence C]"); process.exit(1); }

  const dest = flags.out || "ratta-skills";
  const items = flags["per-card"] ? gen.perCard : [gen.bundle];
  let written = 0;
  for (const s of items) {
    const dir = path.join(dest, s.name);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "SKILL.md"), s.markdown);
    written++;
  }
  console.log(`exported ${written} skill ${flags["per-card"] ? "folders" : "bundle"} (${gen.count} cards) → ${path.resolve(dest)}`);
  console.log("drop-in for Claude Code:  cp -r " + path.resolve(dest) + "/* ~/.claude/skills/");
}

function cmdInstall(args) {
  const { flags, positional } = parseFlags(args);
  const client = String(flags.client || positional[0] || "").toLowerCase();
  const CLIENTS = ["claude", "dsh", "codex", "cursor", "generic"];
  if (!CLIENTS.includes(client)) {
    console.error(`Usage: ratta install --client <${CLIENTS.join("|")}> [--http|--stdio] [--url H] [--token T] [--apply]`);
    process.exit(1);
  }
  const cfg = config.load();
  const reg = install.buildRegistration({
    client,
    transport: flags.http ? "http" : "stdio",
    url: flags.url || cfg.hubUrl,
    host: flags.host || cfg.hubHost,
    port: flags.port || cfg.hubPort,
    token: flags.token || cfg.token,
  });
  console.log(`ratta install --client ${client}  (${reg.kind}${flags.http ? ", http hub" : ", stdio"})\n`);
  console.log(reg.text);
  if (!flags.apply) { console.log("\nPrinted only — add --apply to register it."); return; }

  if (client === "claude" && reg.argv) {
    if (process.env.RATTA_INSTALL_DRYRUN === "1") { console.log("\n[dryrun] would run: " + reg.argv.join(" ")); return; }
    const r = spawnSync(reg.argv[0], reg.argv.slice(1), { stdio: "inherit" });
    console.log(r.status === 0 ? "\nRegistered in Claude Code." : `\n'claude mcp add' exited ${r.status}`);
    return;
  }
  if (client === "dsh") {
    const file = flags.path || process.env.RATTA_CORDIS_PATH || path.join(os.homedir(), ".dsh", "cordis.patch.yml");
    let text = ""; try { text = fs.readFileSync(file, "utf8"); } catch {}
    const res = install.insertCordisRow(text, reg.text, { replace: true });
    if (!res.changed) { console.log(`\n${file}: ratta-mcp already present.`); return; }
    if (fs.existsSync(file)) fs.copyFileSync(file, file + ".bak-" + new Date().toISOString().replace(/[:.]/g, "-"));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, res.text);
    console.log(`\n${res.action} ratta-mcp in ${file}. Restart dsh-web to apply.`);
    return;
  }
  console.log(`\nPaste the ${reg.kind} snippet above into your ${client} config.`);
}

function cmdInit(args) {
  const force = (args || []).includes("--force");
  const cfg = config.load();
  const found = paths.detect();
  console.log("ratta init — detecting local agent harnesses\n");
  if (found.length === 0) console.log("  (no standard harness directories found on this machine)");
  for (const f of found) console.log(`  + ${paths.HARNESS_LABELS[f.harness] || f.harness}: ${f.root}`);
  console.log(cfg.notesRoots.length ? `  + notes: ${cfg.notesRoots.join(", ")}`
    : "  . notes: none set (point `notes.roots` in the config at your .md folders)");

  const dest = path.join(rattaHome(), "config.json");
  const starter = {
    home: rattaHome(),
    hub: { host: cfg.hubHost || "127.0.0.1", port: Number(cfg.hubPort) || 8791 },
    notes: { roots: cfg.notesRoots },
    antigravity: { roots: cfg.antigravityRoots },
  };
  fs.mkdirSync(rattaHome(), { recursive: true });
  if (fs.existsSync(dest) && !force) {
    console.log(`\n  config already exists at ${dest} (use --force to overwrite)`);
  } else {
    fs.writeFileSync(dest, JSON.stringify(starter, null, 2) + "\n");
    console.log(`\n  wrote starter config: ${dest}`);
  }
  console.log("\nNext:");
  console.log("  ratta ingest all        # capture what was detected");
  console.log("  ratta search \"<topic>\"  # recall from it");
  console.log("  register Ratta as an MCP server in your agent (see QUICKSTART.md)");
}

function cmdShip(args) {
  const { flags, positional } = parseFlags(args);
  const target = positional[0] || "all";

  if (!(["dsh", "claude", "all"].includes(target))) {
    console.error(`Unknown ship target: ${target}. Use dsh, claude, or all.`);
    process.exit(1);
  }

  const url = flags.to || config.load().hubUrl;
  if (!url) {
    console.error("Usage: ratta ship [dsh|claude|all] --to <url> [--token <t>] [--dsh-root <home>] [--claude-root <home>]");
    process.exit(1);
  }

  const token = flags.token || config.load().token || null;
  const homeDir = os.homedir();
  const dshRoot = flags["dsh-root"] || homeDir;
  const claudeRoot = flags["claude-root"] || homeDir;

  const traces = [];
  let rejected = 0;

  if (target === "dsh" || target === "all") {
    for (const s of dshAdapter.discover(dshRoot)) {
      try {
        traces.push(dshAdapter.parse(s.file));
      } catch {
        rejected++;
      }
    }
  }

  if (target === "claude" || target === "all") {
    for (const s of claudeAdapter.discover(claudeRoot)) {
      try {
        traces.push(claudeAdapter.parse(s.file));
      } catch {
        rejected++;
      }
    }
  }

  // --to is the hub BASE url; append /ingest only when the user didn't.
  // (Strips a trailing slash so a double /ingest/ingest never forms.)
  const base = url.replace(/\/+$/, "");
  const finalUrl = /\/ingest$/.test(base) ? base : base + "/ingest";

  let parsedUrl;
  try {
    parsedUrl = new URL(finalUrl);
  } catch {
    console.error(`ratta ship: invalid URL: ${finalUrl}`);
    process.exit(1);
  }

  const transport = parsedUrl.protocol === "https:" ? https : http;
  const body = JSON.stringify(traces);

  return new Promise((resolve) => {
    const reqOpts = {
      method: "POST",
      hostname: parsedUrl.hostname,
      port: parsedUrl.port || (parsedUrl.protocol === "https:" ? 443 : 80),
      path: parsedUrl.pathname + parsedUrl.search,
      headers: {
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(body),
      },
    };

    if (token) {
      reqOpts.headers["Authorization"] = `Bearer ${token}`;
    }

    const req = transport.request(reqOpts, (res) => {
      let responseBody = "";
      res.on("data", (chunk) => { responseBody += chunk; });
      res.on("end", () => {
        let serverRejected = 0;
        try {
          const result = JSON.parse(responseBody);
          if (typeof result.rejected === "number") serverRejected = result.rejected;
        } catch {}
        console.log(`Shipped ${traces.length} traces (${rejected + serverRejected} rejected)`);
        resolve(0);
      });
    });

    req.on("error", (e) => {
      console.error(`ratta ship: ${e.message}`);
      resolve(1);
    });

    req.setTimeout(30000, () => {
      req.destroy(new Error("ship request timed out after 30s"));
    });

    req.write(body);
    req.end();
  });
}

function cmdTraces(args) {
  const { flags } = parseFlags(args);
  const index = readIndex();
  let entries = Object.entries(index).map(([sessionId, e]) => ({ sessionId, ...e }));

  if (flags.harness) entries = entries.filter((e) => e.harness === flags.harness);
  entries.sort((a, b) => (a.startedAt || "") < (b.startedAt || "") ? 1 : -1);
  if (flags.limit != null) {
    const n = parseInt(flags.limit, 10);
    if (Number.isFinite(n) && n >= 0) entries = entries.slice(0, n);
  }

  if (entries.length === 0) {
    console.log("No traces found. Run: ratta ingest");
    return;
  }

  for (const e of entries) {
    const s = e.summary || {};
    const c = s.counts || {};
    const tools = c.tool || 0;
    const cmds = c.command || 0;
    const files = (s.files || []).length;
    const err = s.anyError ? "  [error]" : "";
    console.log(`${e.sessionId}  ${e.harness}  ${e.startedAt || "?"}  cwd=${e.cwd || "?"}  tools=${tools} cmds=${cmds} files=${files}${err}`);
  }
}

function cmdShow(args) {
  const { positional } = parseFlags(args);
  const sessionId = positional[0];

  if (!sessionId) {
    console.error("Usage: ratta show <sessionId>");
    process.exit(1);
  }

  let trace;
  try {
    trace = store.get(sessionId);
  } catch {
    console.error(`Session not found: ${sessionId}`);
    process.exit(1);
  }

  console.log(`Session: ${trace.sessionId}`);
  console.log(`Harness: ${trace.harness}`);
  console.log(`CWD:     ${trace.cwd}`);
  console.log(`Model:   ${trace.model}`);
  console.log(`Started: ${trace.startedAt}`);
  console.log(`Events:  ${trace.events.length}`);
  console.log("");

  for (let i = 0; i < trace.events.length; i++) {
    const ev = trace.events[i];
    const text = ev.text || ev.name || "";
    const flag = ev.ok === false ? " ✗" : ev.ok === true ? " ✓" : "";
    const label = ev.name && ev.kind === "tool" ? `${ev.kind}(${ev.name})` : ev.kind;
    const truncated = text.length > 140 ? text.slice(0, 140) + "…" : text;
    console.log(`[${i + 1}] ${label}${flag}${truncated ? ": " + truncated : ""}`);
  }
}

function cmdSearch(args) {
  const { flags, positional } = parseFlags(args);
  const query = positional.join(" ").trim();

  if (!query) {
    console.error("Usage: ratta search <query> [--harness <name>] [--limit <n>]");
    process.exit(1);
  }

  // Fast path: rank against the index-backed searchText + small cards, no
  // full-trace reload. Falls back to a readable message when nothing stored.
  const opts = {};
  if (flags.harness) opts.harness = flags.harness;
  if (flags.limit != null) opts.limit = parseInt(flags.limit, 10);
  const hits = recall.searchIndex(query, opts);

  if (hits.length === 0) {
    console.log("No results.");
    return;
  }

  for (const h of hits) {
    console.log(`[${h.type}] ${h.id}  (score ${h.score})  ${h.title}`);
  }
}

async function cmdDistill(args) {
  const { flags } = parseFlags(args || []);
  const approvals = require("../src/approvals");
  const dstState = require("../src/distill-state");
  const traces = loadTraces({ harness: flags.harness });
  // Heuristics are deterministic + free, so always recomputed (unless curated-only).
  const heuristic = flags["only-llm"] ? [] : distill(traces);

  // Preserve previously-distilled LLM cards across runs — plain `distill` must not
  // wipe curated knowledge. --full discards them for a clean regeneration.
  let llmCards = flags.full ? [] : loadKnowledge().filter((c) => c.method === "llm");
  if (flags.llm) {
    const { distillLlm } = require("../src/distill-llm");
    const cfg = config.load();
    const llmCfg = (cfg.raw && cfg.raw.llm) || {};
    const baseUrl = flags["llm-url"] || process.env.RATTA_LLM_URL || llmCfg.url || "http://127.0.0.1:8010/v1";
    const model = flags["llm-model"] || process.env.RATTA_LLM_MODEL || llmCfg.model || "auto";
    const apiKey = flags["llm-key"] || process.env.RATTA_LLM_KEY || llmCfg.key || "";
    const limit = Number(flags["llm-limit"]) || (flags["all-traces"] ? Infinity : 40);
    const state = dstState.read();
    let target = traces.slice().sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt)));
    if (!flags.full) target = target.filter((t) => dstState.isNew(state, t)); // incremental
    target = target.slice(0, limit);
    // Preserve prior LLM cards whose source session is NOT being reprocessed (so an
    // incremental run only adds/refreshes for new traces), unless --full.
    const reprocessed = new Set(target.map((t) => t.sessionId));
    const kept = llmCards.filter((c) => !(c.sources || []).some((s) => reprocessed.has(s)));
    console.log(`[llm] ${target.length} new/changed trace(s) -> ${baseUrl} (${model})${flags.full ? " [full]" : " [incremental]"}; keeping ${kept.length} prior LLM card(s)`);
    const fresh = await distillLlm(target, { baseUrl, model, apiKey, logger: (m) => console.log("  " + m) });
    const m = new Map();
    for (const c of kept) m.set(normKey(c), c);
    for (const c of fresh) m.set(normKey(c), c);
    llmCards = Array.from(m.values());
    for (const t of target) dstState.mark(state, t);
    dstState.write(state);
  }

  // Merge heuristic + LLM (LLM supersedes a same-title heuristic), apply approvals,
  // drop rejected. Cards get a persisted `status` (heuristic=approved, llm=candidate
  // unless reviewed) so `ratta knowledge approve|reject` and skills --approved-only work.
  const byKey = new Map();
  for (const c of heuristic) byKey.set(normKey(c), c);
  for (const c of llmCards) byKey.set(normKey(c), c);
  const cards = approvals.apply(Array.from(byKey.values()), { dropRejected: true });

  const kDir = knowledgeDir();
  fs.mkdirSync(kDir, { recursive: true });
  for (const f of safeReaddir(kDir)) {
    if (f.endsWith(".json")) fs.rmSync(path.join(kDir, f), { force: true });
  }
  for (const card of cards) {
    fs.writeFileSync(path.join(kDir, `${card.id}.json`), JSON.stringify(card, null, 2), "utf8");
  }

  const byType = {}; const byMethod = {}; const byStatus = {};
  for (const card of cards) {
    byType[card.type] = (byType[card.type] || 0) + 1;
    const mm = card.method || "heuristic"; byMethod[mm] = (byMethod[mm] || 0) + 1;
    const st = card.status || "approved"; byStatus[st] = (byStatus[st] || 0) + 1;
  }
  console.log(`Distilled ${cards.length} cards from ${traces.length} traces:`);
  for (const [type, count] of Object.entries(byType).sort()) console.log(`  ${type}: ${count}`);
  console.log("  by method: " + Object.entries(byMethod).map(([k, v]) => `${k}=${v}`).join("  "));
  console.log("  by status: " + Object.entries(byStatus).map(([k, v]) => `${k}=${v}`).join("  "));
}

function cmdKnowledge(args) {
  const { flags, positional } = parseFlags(args);
  const sub = positional[0];
  const approvals = require("../src/approvals");
  const kDir = knowledgeDir();
  const findCard = (id) => { try { return JSON.parse(fs.readFileSync(path.join(kDir, id + ".json"), "utf8")); } catch { return null; } };
  function setStatus(card, status) {
    approvals.set(card, status);
    const f = path.join(kDir, card.id + ".json");
    if (fs.existsSync(f)) { const c = findCard(card.id) || card; c.status = status; fs.writeFileSync(f, JSON.stringify(c, null, 2)); }
  }

  if (sub === "candidates") {
    const cs = loadKnowledge().filter((c) => c.status === "candidate");
    if (!cs.length) return console.log("no candidate cards. Run: ratta distill --llm");
    cs.forEach((c) => console.log(`[candidate ${c.confidence}] ${c.title}  (${c.id})`));
    console.log("\napprove: ratta knowledge approve <id> | --all [--type T] [--min-confidence C]\nreject:  ratta knowledge reject <id>");
    return;
  }
  if (sub === "approve" || sub === "reject") {
    const status = sub === "approve" ? "approved" : "rejected";
    let targets = [];
    if (flags.all) targets = loadKnowledge().filter((c) =>
      (!flags.type || c.type === flags.type) &&
      (flags["min-confidence"] == null || (c.confidence || 0) >= Number(flags["min-confidence"])) &&
      (sub === "approve" ? c.status !== "approved" : c.status !== "rejected"));
    else if (positional[1]) { const c = findCard(positional[1]); if (!c) { console.error("no card " + positional[1]); process.exit(1); } targets = [c]; }
    else { console.error("Usage: ratta knowledge " + sub + " <id> | --all [--type T] [--min-confidence C]"); process.exit(1); }
    for (const c of targets) setStatus(c, status);
    console.log(`${sub}d ${targets.length} card(s).` + (sub === "reject" ? " Rejected cards are dropped on the next distill and excluded from skills." : ""));
    return;
  }
  if (sub) { console.error("Usage: ratta knowledge [candidates | approve | reject] [id | --all ...]  (no subcommand = list)"); process.exit(1); }

  const cards = loadKnowledge();
  const filtered = flags.type ? cards.filter((c) => c.type === flags.type) : cards;
  if (filtered.length === 0) {
    console.log("No knowledge cards. Run: ratta distill");
    return;
  }
  filtered.sort((a, b) => (a.type < b.type ? -1 : a.type > b.type ? 1 : (a.title < b.title ? -1 : 1)));
  for (const card of filtered) {
    const src = Array.isArray(card.sources) ? card.sources.map((s) => s.sessionId || s).join(",") : "";
    const tag = (card.method ? "/" + card.method : "") + (card.status && card.status !== "approved" ? "/" + card.status : "");
    console.log(`[${card.type}${tag}] ${card.title}  (${card.id})  conf ${card.confidence}${src ? "  <- " + src : ""}`);
  }
}

function cmdStatus() {
  const s = store.status();
  console.log(`RATTA_HOME:  ${rattaHome()}`);
  console.log(`Traces:      ${s.traces}`);
  console.log(`Knowledge:   ${s.knowledge}`);
  console.log(`Last ingest: ${s.lastIngest || "never"}`);
}

function safeReaddir(dir) {
  try {
    return fs.readdirSync(dir);
  } catch {
    return [];
  }
}

function main() {
  const args = process.argv.slice(2);
  const command = args[0];

  if (!command || command === "--help" || command === "-h" || command === "help") {
    help();
    return 0;
  }

  switch (command) {
    case "ingest": return cmdIngest(args.slice(1));
    case "ship": return cmdShip(args.slice(1));
    case "init": return cmdInit(args.slice(1));
    case "install": return cmdInstall(args.slice(1));
    case "share": return cmdShare(args.slice(1));
    case "shares": return cmdShare(["--list"]);
    case "unshare": return cmdUnshare(args.slice(1));
    case "skills": return cmdSkills(args.slice(1));
    case "security": return cmdSecurity(args.slice(1));
    case "traces": return cmdTraces(args.slice(1));
    case "show": return cmdShow(args.slice(1));
    case "search": return cmdSearch(args.slice(1));
    case "distill": return cmdDistill(args.slice(1));
    case "knowledge": return cmdKnowledge(args.slice(1));
    case "status": return cmdStatus();
    default:
      console.error(`Unknown command: ${command}`);
      help();
      return 1;
  }
}

try {
  const result = main();
  if (result && typeof result.then === "function") {
    result.then((code) => { process.exitCode = code || 0; }).catch((e) => {
      console.error(`ratta: ${e.message}`);
      process.exitCode = 1;
    });
  } else {
    process.exitCode = result || 0;
  }
} catch (e) {
  console.error(`ratta: ${e.message}`);
  process.exitCode = 1;
}
