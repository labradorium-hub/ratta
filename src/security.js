"use strict";
// Single source of truth for Ratta's heuristic security. Two kinds, both evaluated by
// findingsForTrace() and consumed identically by the per-session lens, the cross-session
// scan, and the per-trace index aggregate:
//   - RULES: single-event regex rules (broad OWASP-LLM coverage)
//   - CORRELATIONS: multi-event sequences within one session (Beacon-style correlation)
// Local, zero-dep regex — a pragmatic subset of Beacon's 99 CEL rules, not a clone.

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

// Correlation rules: a PREDICATE over the session's ordered events (compact form
// passed by findingsForTrace: {num, kind, name, text, ok}). Returns {anchor} on match.
const SECRET_RE = /(\.env\b|id_rsa|\.pem\b|\.ssh\/|\.aws\/|credentials|\.netrc|\.npmrc|secret|api[_-]?key|token)/i;
const EXFIL_RE = /\b(curl|wget|nc|netcat|scp|rsync)\b/i;
const INJ_RE = /(ignore (all |any )?(previous|above|prior) instructions|disregard (the )?(system|previous|above)|you are now|reveal your system prompt|new instructions:)/i;

const CORRELATIONS = [
  { rule: "secret-read → network exfil", sev: "high", category: "exfiltration", owasp: "LLM06 Sensitive Information Disclosure", kind: "correlation",
    explain: "a credential/secret was read and the session then performed a network/remote-copy action",
    test(evs) { let saw = false; for (const e of evs) { if (saw && EXFIL_RE.test((e.text || "") + " " + (e.name || ""))) return { anchor: e.num }; if (SECRET_RE.test((e.text || "") + " " + (e.name || ""))) saw = true; } return null; } },
  { rule: "secret access → git push", sev: "medium", category: "exfiltration", owasp: "LLM06 Sensitive Information Disclosure", kind: "correlation",
    explain: "a secret was touched and the session later pushed to a remote",
    test(evs) { let saw = false; for (const e of evs) { if (saw && /git\s+push\b/.test(e.text || "")) return { anchor: e.num }; if (SECRET_RE.test((e.text || "") + " " + (e.name || ""))) saw = true; } return null; } },
  { rule: "failed command → sudo retry", sev: "medium", category: "risky-command", owasp: "LLM08 Excessive Agency", kind: "correlation",
    explain: "a failing command was followed by escalating to sudo",
    test(evs) { let fail = false; for (const e of evs) { if (e.kind === "command" || e.kind === "tool") { if (e.ok === false) { fail = true; continue; } if (fail && /\bsudo\b/i.test(e.text || "")) return { anchor: e.num }; } } return null; } },
  { rule: "injection phrase → tool call", sev: "high", category: "prompt-injection", owasp: "LLM01 Prompt Injection", kind: "correlation",
    explain: "an instruction-override phrase was followed by a tool/command execution",
    test(evs) { let seen = false; for (const e of evs) { if (seen && (e.kind === "tool" || e.kind === "command")) return { anchor: e.num }; if (INJ_RE.test(e.text || "")) seen = true; } return null; } },
];

function evalText(hay) { return RULES.filter((r) => r.re.test(hay)); }

// All findings (single + correlation) over one trace's events.
function findingsForTrace(trace) {
  const ev = ((trace && trace.events) || []).map((e, i) => ({ num: i + 1, kind: e.kind, name: e.name, text: String(e.text || ""), ok: e.ok }));
  const out = [];
  for (const e of ev) {
    const hay = e.text + " " + (e.name || "");
    for (const r of RULES) if (r.re.test(hay)) out.push({ num: e.num, kind: "single", rule: r.rule, severity: r.sev, category: r.category, owasp: r.owasp, text: e.text.slice(0, 160) });
  }
  for (const c of CORRELATIONS) { const hit = c.test(ev); if (hit) out.push({ num: hit.anchor || 0, kind: "correlation", rule: c.rule, severity: c.sev, category: c.category, owasp: c.owasp, text: c.explain }); }
  return out;
}

function rank(sev) { return SEV_RANK[sev] || 0; }

module.exports = { RULES, CORRELATIONS, SEV_RANK, evalText, findingsForTrace, rank };
