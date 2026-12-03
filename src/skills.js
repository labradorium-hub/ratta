"use strict";
// Export Ratta knowledge cards as Agent Skills (SKILL.md bundles) — the same shape
// agent-beacon ships (skills/<name>/SKILL.md with YAML frontmatter name + description).
// Pure generation here; the CLI writes files, the hub serves a download. Zero deps.

const TYPE_LABEL = {
  workflow: "Workflow", error_fix: "Error fix", convention: "Convention",
  command: "Command", file_hotspot: "File hotspot", other: "Knowledge",
};

function slugify(s) {
  return String(s || "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "card";
}
// Agent Skill name: ^[a-z0-9]([a-z0-9-]*[a-z0-9])?$ , <= 64 chars.
function safeName(s) {
  let n = String(s).toLowerCase().replace(/[^a-z0-9-]/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");
  n = n.replace(/^[^a-z0-9]+/, "").replace(/[^a-z0-9]+$/, "");
  return n.slice(0, 64) || "ratta-skill";
}
function oneLine(s) {
  return String(s || "").replace(/\s+/g, " ").replace(/[\r\n]+/g, " ").trim().slice(0, 1024);
}
function frontmatter(name, description) {
  return "---\nname: " + name + "\ndescription: " + oneLine(description) + "\n---\n";
}
function provenance(card) {
  const n = (card.sources || []).length;
  const conf = card.confidence != null ? " · confidence " + card.confidence : "";
  return "_Distilled by Ratta from " + n + " captured session" + (n === 1 ? "" : "s") + conf + "._";
}

function cardToSkill(card, used) {
  let name = safeName("ratta-" + (card.type || "other") + "-" + slugify(card.title));
  if (used.has(name)) { let i = 2; while (used.has(name + "-" + i)) i++; name = name + "-" + i; }
  used.add(name);
  const tags = card.tags && card.tags.length ? " Keywords: " + card.tags.join(", ") + "." : "";
  const desc = oneLine(
    (TYPE_LABEL[card.type] || "Knowledge") + ": " + (card.title || "") + ". " +
    (card.body || "").slice(0, 240) + tags + " (Ratta memory)"
  );
  const md = frontmatter(name, desc) + "\n# " + (card.title || name) + "\n\n" +
    "**Type:** " + (TYPE_LABEL[card.type] || card.type) + "\n\n" + (card.body || "") + "\n\n" +
    "## When to use\n\nRecall this when a similar task, error, or tool appears — " +
    "it is a pattern your agents have already learned. Apply, then verify against current files.\n\n" +
    provenance(card) + "\n";
  return { name, folder: name + "/", file: name + "/SKILL.md", description: desc, markdown: md, card };
}

function bundleSkill(cards, { name = "ratta-knowledge" } = {}) {
  const byType = {};
  for (const c of cards) (byType[c.type || "other"] = byType[c.type || "other"] || []).push(c);
  const order = ["error_fix", "workflow", "command", "convention", "file_hotspot", "other"];
  let body = "# " + name + "\n\n" +
    "Your agents' accumulated knowledge — error→fixes, workflows, commands and conventions " +
    "distilled by Ratta from every captured session across your tools. Consult this before " +
    "re-solving something you may already have fixed.\n\n";
  for (const t of order.concat(Object.keys(byType).filter((k) => !order.includes(k)))) {
    const list = byType[t];
    if (!list || !list.length) continue;
    body += "\n## " + (TYPE_LABEL[t] || t) + " (" + list.length + ")\n\n";
    for (const c of list) {
      body += "### " + (c.title || "Untitled") + "\n\n" + (c.body || "") + "\n\n" +
        provenance(c) + "\n\n";
    }
  }
  const desc = oneLine("Ratta knowledge: " + cards.length + " distilled lessons (error fixes, workflows, commands, conventions) from your AI-agent history. Consult before re-solving known problems.");
  return { name: safeName(name), folder: safeName(name) + "/", file: safeName(name) + "/SKILL.md", description: desc, markdown: frontmatter(safeName(name), desc) + "\n" + body };
}

// cards -> { perCard: [skill], bundle: skill }
function generate(cards, { type, minConfidence = 0 } = {}) {
  let list = Array.isArray(cards) ? cards.slice() : [];
  if (type) list = list.filter((c) => c.type === type);
  if (minConfidence > 0) list = list.filter((c) => (c.confidence == null ? 0 : c.confidence) >= minConfidence);
  const used = new Set();
  const perCard = list.map((c) => cardToSkill(c, used));
  return { count: list.length, perCard, bundle: bundleSkill(list) };
}

// A Beacon-style multi-runtime plugin bundle: one skill + manifests for
// Claude / Cursor / Gemini + an mcp.json that points at the Ratta MCP server.
function pluginBundle(cards, { name = "ratta-knowledge" } = {}) {
  const b = bundleSkill(cards, { name });
  const mcp = JSON.stringify({ mcpServers: { ratta: { command: "node", args: ["ratta-mcp.js"] } } }, null, 2);
  const plugin = JSON.stringify(
    { name: b.name, description: "Ratta knowledge — your agents' accumulated memory, as an Agent Skill.", version: "0.1.0", author: { name: "Ratta" } },
    null, 2
  );
  const cursor = JSON.stringify({ name: b.name, mcpServers: { ratta: { command: "node", args: ["ratta-mcp.js"] } } }, null, 2);
  const gemini = JSON.stringify({ name: b.name, contextFileName: "GEMINI.md", mcpServers: { ratta: { command: "node", args: ["ratta-mcp.js"] } } }, null, 2);
  const readme = "# Ratta knowledge plugin\n\nBundle skill `skills/" + b.name + "/SKILL.md` (" + cards.length +
    " cards) + `mcp.json` wiring the Ratta MCP server.\n\n- Claude: install the skill into `~/.claude/skills/" + b.name + "/` and add `mcp.json`.\n- Cursor: `cursor.json`. Gemini: `gemini-extension.json`.\n";
  const files = {};
  files["skills/" + b.name + "/SKILL.md"] = b.markdown;
  files[".claude-plugin/plugin.json"] = plugin;
  files["plugin.json"] = plugin;
  files["mcp.json"] = mcp;
  files[".mcp.json"] = mcp;
  files["cursor.json"] = cursor;
  files["gemini-extension.json"] = gemini;
  files["README.md"] = readme;
  return { name: b.name, files };
}

module.exports = { generate, cardToSkill, bundleSkill, slugify, safeName, frontmatter, pluginBundle };
