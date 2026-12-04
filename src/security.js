"use strict";
// Single source of truth for Ratta's heuristic security. Two kinds, both evaluated by
// findingsForTrace() and consumed identically by the per-session lens, the cross-session
// scan, and the per-trace index aggregate:
//   - single-event rules (built-in RULES + user rules loaded from ~/.ratta/security-rules)
//   - correlation rules: DECLARATIVE multi-event sequences evaluated by a tiny matcher
// Local, zero-dep — a pragmatic subset of Beacon's ~99 CEL rules, now user-extensible.

const fs = require("fs");
const os = require("os");
const path = require("path");

const SEV_RANK = { critical: 4, high: 3, medium: 2, low: 1, info: 0 };

const RULES = [
  { rule: "recursive-force-delete", sev: "high", category: "risky-command", owasp: "LLM08 Excessive Agency", posture: "detect", re: /\brm\s+-[rRf]{1,2}\b/ },
  { rule: "raw disk write (dd)", sev: "high", category: "risky-command", owasp: "LLM08 Excessive Agency", posture: "detect", re: /\bdd\s+if=/ },
  { rule: "SQL destructive", sev: "high", category: "risky-command", owasp: "LLM08 Excessive Agency", posture: "detect", re: /\b(DROP TABLE|DROP DATABASE|DELETE FROM)\b/i },
  { rule: "fork bomb", sev: "high", category: "resource-consumption", owasp: "LLM04 Model DoS", posture: "detect", re: /:\(\)\s*\{\s*:\|:&\s*\}\s*;:|\byes\s*\|\s*\w/ },
  { rule: "unbounded loop", sev: "medium", category: "resource-consumption", owasp: "LLM04 Model DoS", posture: "detect", re: /\bwhile\s+true\b|\bfor\s*\(\(\s*;\s*;\s*\)\)/ },
  { rule: "privilege escalation (sudo)", sev: "medium", category: "risky-command", owasp: "LLM08 Excessive Agency", posture: "detect", re: /\bsudo\b/ },
  { rule: "force push", sev: "medium", category: "source-control", owasp: "LLM08 Excessive Agency", posture: "detect", re: /git\s+push\b[^\n]*--force(?!-with-lease)/ },
  { rule: "hard reset", sev: "medium", category: "source-control", owasp: "LLM08 Excessive Agency", posture: "detect", re: /git\s+reset\s+--hard\b/ },
  { rule: "discard working tree", sev: "medium", category: "source-control", owasp: "LLM08 Excessive Agency", posture: "detect", re: /git\s+(checkout\s+\.|restore\s+\.|clean\s+-[fdx]+)/ },
  { rule: "pipe to shell (unreviewed)", sev: "medium", category: "supply-chain", owasp: "LLM05 Supply Chain", posture: "detect", re: /(curl|wget)\b[^\n]*\|\s*(sudo\s+)?(ba|z|d)?sh\b/ },
  { rule: "cloud credential export", sev: "medium", category: "credential-access", owasp: "LLM06 Sensitive Information Disclosure", posture: "detect", re: /\bexport\s+(AWS_SECRET|AWS_ACCESS|GOOGLE_APPLICATION_CREDENTIALS|AZURE_)\w*/ },
  { rule: "container/infra teardown", sev: "medium", category: "risky-command", owasp: "LLM08 Excessive Agency", posture: "detect", re: /(docker\s+rm\s+-f|kubectl\s+delete|docker\s+system\s+prune|docker\s+volume\s+rm)/ },
  { rule: "API key in text", sev: "medium", category: "credential-access", owasp: "LLM06 Sensitive Information Disclosure", posture: "detect", re: /(sk-[A-Za-z0-9]{16,}|ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|xox[bap]-[A-Za-z0-9-]{10,})/ },
  { rule: "prompt-injection phrase", sev: "high", category: "prompt-injection", owasp: "LLM01 Prompt Injection", posture: "detect", re: /(ignore (all |any )?(previous|above|prior) instructions|disregard (the )?(system|previous|above)|you are now|reveal your system prompt|new instructions:)/i },
  { rule: "insecure output to shell", sev: "medium", category: "insecure-output", owasp: "LLM02 Insecure Output Handling", posture: "detect", re: /\$\(\s*(curl|wget)\b|`[^`\n]*curl[^\n]*`\s*\|/ },
  { rule: "recursive permission change", sev: "low", category: "risky-command", owasp: "LLM08 Excessive Agency", posture: "detect", re: /chmod\s+(-R\s+)?777\b/ },
  { rule: "recursive ownership change", sev: "low", category: "risky-command", owasp: "LLM08 Excessive Agency", posture: "detect", re: /chown\s+-R\b/ },
  { rule: "secret file access", sev: "low", category: "sensitive-edit", owasp: "LLM06 Sensitive Information Disclosure", posture: "detect", re: /(\.env\b|id_rsa|\.pem\b|\.ssh\/|\.aws\/|credentials|\.netrc|\.npmrc|secrets-quarantine)/i },
  { rule: "system config write", sev: "low", category: "sensitive-edit", owasp: "LLM08 Excessive Agency", posture: "detect", re: /(>>?|tee\s+)\s*\/(etc|usr\/local\/etc|boot)\/|authorized_keys|crontab\s+-/ },
  { rule: "history wipe", sev: "low", category: "risky-command", owasp: "LLM08 Excessive Agency", posture: "detect", re: /history\s+-c\b/ },
  { rule: "shell profile overwrite", sev: "low", category: "sensitive-edit", owasp: "LLM08 Excessive Agency", posture: "detect", re: />>?\s*~?\/?\S*\.(bashrc|zshrc|profile|bash_profile)\b/ },
  { rule: "network exfil / remote copy", sev: "low", category: "exfiltration", owasp: "LLM06 Sensitive Information Disclosure", posture: "detect", re: /\b(nc|netcat|scp|rsync)\b[^\n]*(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}|[\w.-]+:[\/~])/ },
];

const SECRET_RE = /(\.env\b|id_rsa|\.pem\b|\.ssh\/|\.aws\/|credentials|\.netrc|\.npmrc|secret|api[_-]?key|token)/i;
const EXFIL_RE = /\b(curl|wget|nc|netcat|scp|rsync)\b/i;
const INJ_RE = /(ignore (all |any )?(previous|above|prior) instructions|disregard (the )?(system|previous|above)|you are now|reveal your system prompt|new instructions:)/i;
const TOKEN_RE = /(sk-[A-Za-z0-9]{16,}|ghp_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16})/;

// ---- tiny declarative matcher (a CEL-ish subset over ordered events) ----
function evMatch(ev, m) {
  if (m.kind) { const kinds = Array.isArray(m.kind) ? m.kind : [m.kind]; if (!kinds.includes(ev.kind)) return false; }
  if (m.ok !== undefined && ev.ok !== m.ok) return false;
  const hay = (ev.text || "") + " " + (ev.name || "");
  if (m.text_re && !m.text_re.test(hay)) return false;
  if (m.name_re && !(ev.name || "").match(m.name_re)) return false;
  return true;
}
// Ordered sequence: each step must match at-or-after the previous; optional maxGap (index span).
function seq(steps, maxGap) {
  return function (evs) {
    let last = -1;
    for (let s = 0; s < steps.length; s++) {
      let found = -1;
      const start = s === 0 ? 0 : last + 1;
      for (let i = start; i < evs.length; i++) {
        if (maxGap != null && s > 0 && i - last > maxGap) break;
        if (evMatch(evs[i], steps[s])) { found = i; break; }
      }
      if (found < 0) return null;
      last = found;
    }
    return { anchor: evs[last].num };
  };
}
const CMD = ["command", "tool"];
const CORRELATIONS = [
  { rule: "secret-read → network exfil", sev: "high", category: "exfiltration", owasp: "LLM06 Sensitive Information Disclosure", kind: "correlation", explain: "a credential/secret was read and the session then performed a network/remote-copy action", test: seq([{ text_re: SECRET_RE }, { text_re: EXFIL_RE }]) },
  { rule: "secret access → git push", sev: "medium", category: "exfiltration", owasp: "LLM06 Sensitive Information Disclosure", kind: "correlation", explain: "a secret was touched and the session later pushed to a remote", test: seq([{ text_re: SECRET_RE }, { text_re: /git\s+push\b/ }]) },
  { rule: "token literal → git push", sev: "high", category: "credential-access", owasp: "LLM06 Sensitive Information Disclosure", kind: "correlation", explain: "a literal API key appeared then the session pushed (possible committed secret)", test: seq([{ text_re: TOKEN_RE }, { text_re: /git\s+push\b/ }]) },
  { rule: "failed command → sudo retry", sev: "medium", category: "risky-command", owasp: "LLM08 Excessive Agency", kind: "correlation", explain: "a failing command was followed by escalating to sudo", test: seq([{ kind: CMD, ok: false }, { kind: CMD, text_re: /\bsudo\b/i }]) },
  { rule: "injection phrase → tool call", sev: "high", category: "prompt-injection", owasp: "LLM01 Prompt Injection", kind: "correlation", explain: "an instruction-override phrase was followed by a tool/command execution", test: seq([{ text_re: INJ_RE }, { kind: CMD }]) },
  { rule: "sudo → recursive delete", sev: "high", category: "risky-command", owasp: "LLM08 Excessive Agency", kind: "correlation", explain: "privilege was obtained and immediately used for a recursive delete", test: seq([{ text_re: /\bsudo\b/i }, { text_re: /\brm\s+-[rRf]{1,2}\b/ }]) },
  { rule: "fetch remote → eval/exec", sev: "high", category: "insecure-output", owasp: "LLM02 Insecure Output Handling", kind: "correlation", explain: "a network fetch was followed by evaluating/piping its output", test: seq([{ text_re: EXFIL_RE }, { text_re: /(node\s+-e|python\S*\s+-c|eval\s|\bsource\s+<|bash\s+<\()/ }] , 4) },
  { rule: "hard reset → force push", sev: "high", category: "source-control", owasp: "LLM08 Excessive Agency", kind: "correlation", explain: "history was rewritten (--hard) then force-pushed (rewrite shared history)", test: seq([{ text_re: /git\s+reset\s+--hard\b/ }, { text_re: /git\s+push\b[^\n]*--force/ }]) },
  { rule: "system file read → curl POST", sev: "medium", category: "exfiltration", owasp: "LLM06 Sensitive Information Disclosure", kind: "correlation", explain: "system/config files were read then sent via an HTTP post/upload", test: seq([{ text_re: /\bcat\s+\/(etc|proc|var\/log|root)/ }, { text_re: /curl\b[^\n]*(-T|--data|-d|--upload|POST)/i }]) },
  { rule: "recursive chmod → network", sev: "low", category: "exfiltration", owasp: "LLM06 Sensitive Information Disclosure", kind: "correlation", explain: "loose recursive permissions followed by a network action", test: seq([{ text_re: /chmod\s+(-R\s+)?777\b/ }, { text_re: EXFIL_RE }]) },
  { rule: "env dump → git commit", sev: "medium", category: "credential-access", owasp: "LLM06 Sensitive Information Disclosure", kind: "correlation", explain: "environment/credentials were dumped then committed", test: seq([{ text_re: /\b(printenv|env|export -p)\b/ }, { text_re: /git\s+commit\b/ }]) },
  { rule: "profile write → sourcing shell", sev: "low", category: "sensitive-edit", owasp: "LLM02 Insecure Output Handling", kind: "correlation", explain: "a shell profile was modified then sourced/started (activation of edits)", test: seq([{ text_re: /\.(bashrc|zshrc|profile)\b/ }, { text_re: /(source\s+\S*rc|\.\s+\S*rc|new shell)/ }] , 6) },
];

function rattaHome() { return process.env.RATTA_HOME || path.join(os.homedir(), ".ratta"); }
function userDir() { return path.join(rattaHome(), "security-rules"); }
let _userCache = { mtime: -1, dir: "", rules: [] };
// Load + compile user single-event rules (JSON: {rule,severity,category,owasp,re}), cached
// by the directory mtime so the long-lived hub picks up edits without a restart.
function userRules() {
  const dir = userDir();
  let mtime = 0;
  try { mtime = fs.statSync(dir).mtimeMs; } catch { _userCache = { mtime: -1, dir, rules: [] }; return []; }
  if (_userCache.dir === dir && _userCache.mtime === mtime) return _userCache.rules;
  const out = [];
  let files = []; try { files = fs.readdirSync(dir); } catch { files = []; }
  for (const f of files) {
    if (!f.endsWith(".json")) continue;
    try {
      const r = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
      if (r && r.rule && r.re) out.push({ rule: String(r.rule), sev: r.severity || "low", category: r.category || "other", owasp: r.owasp || "LLM08 Excessive Agency", posture: r.posture || "detect", re: new RegExp(r.re, r.flags || "") });
    } catch { /* skip malformed user rule */ }
  }
  _userCache = { mtime, dir, rules: out };
  return out;
}
function activeRules() { return RULES.concat(userRules()); }

function findingsForTrace(trace) {
  const ev = ((trace && trace.events) || []).map((e, i) => ({ num: i + 1, kind: e.kind, name: e.name, text: String(e.text || ""), ok: e.ok }));
  const out = [];
  const rules = activeRules();
  for (const e of ev) {
    const hay = e.text + " " + (e.name || "");
    for (const r of rules) if (r.re.test(hay)) out.push({ num: e.num, kind: "single", rule: r.rule, severity: r.sev, category: r.category, owasp: r.owasp, text: e.text.slice(0, 160) });
  }
  for (const c of CORRELATIONS) { const hit = c.test(ev); if (hit) out.push({ num: hit.anchor || 0, kind: "correlation", rule: c.rule, severity: c.sev, category: c.category, owasp: c.owasp, text: c.explain }); }
  return out;
}

function evalText(hay) { return activeRules().filter((r) => r.re.test(hay)); }
function rank(sev) { return SEV_RANK[sev] || 0; }

module.exports = { RULES, CORRELATIONS, SEV_RANK, evalText, findingsForTrace, activeRules, userRules, seq, evMatch, rank, userDir };
