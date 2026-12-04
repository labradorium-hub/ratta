"use strict";
// Single source of truth for Ratta's heuristic security rules (used by both the
// per-session Security lens and the global cross-session scan). Local, zero-dep,
// regex-based — a pragmatic subset of Beacon's CEL rule set, not a clone.

const SEV_RANK = { critical: 4, high: 3, medium: 2, low: 1, info: 0 };

// Each rule: heuristic regex (local, zero-dep) + a Beacon-style classification:
// severity, OWASP-LLM category, internal category, and posture (all detect-only;
// Ratta has no enforcement seam). Single source of truth for the lens + the scan.
const RULES = [
  { rule: "recursive-force-delete", sev: "high", category: "risky-command", owasp: "LLM08 Excessive Agency", posture: "detect", re: /\brm\s+-[rRf]{1,2}\b/ },
  { rule: "raw disk write (dd)", sev: "high", category: "risky-command", owasp: "LLM08 Excessive Agency", posture: "detect", re: /\bdd\s+if=/ },
  { rule: "SQL destructive", sev: "high", category: "risky-command", owasp: "LLM08 Excessive Agency", posture: "detect", re: /\b(DROP TABLE|DROP DATABASE|DELETE FROM)\b/i },
  { rule: "privilege escalation (sudo)", sev: "medium", category: "risky-command", owasp: "LLM08 Excessive Agency", posture: "detect", re: /\bsudo\b/ },
  { rule: "force push", sev: "medium", category: "source-control", owasp: "LLM08 Excessive Agency", posture: "detect", re: /git\s+push\b[^\n]*--force(?!-with-lease)/ },
  { rule: "hard reset", sev: "medium", category: "source-control", owasp: "LLM08 Excessive Agency", posture: "detect", re: /git\s+reset\s+--hard\b/ },
  { rule: "pipe to shell (unreviewed)", sev: "medium", category: "supply-chain", owasp: "LLM05 Supply Chain", posture: "detect", re: /(curl|wget)\b[^\n]*\|\s*(sudo\s+)?(ba|z|d)?sh\b/ },
  { rule: "cloud credential export", sev: "medium", category: "credential-access", owasp: "LLM06 Sensitive Information Disclosure", posture: "detect", re: /\bexport\s+(AWS_SECRET|AWS_ACCESS|GOOGLE_APPLICATION_CREDENTIALS|AZURE_)\w*/ },
  { rule: "container/infra teardown", sev: "medium", category: "risky-command", owasp: "LLM08 Excessive Agency", posture: "detect", re: /(docker\s+rm\s+-f|kubectl\s+delete|docker\s+system\s+prune)/ },
  { rule: "API key in text", sev: "medium", category: "credential-access", owasp: "LLM06 Sensitive Information Disclosure", posture: "detect", re: /(sk-[A-Za-z0-9]{16,}|ghp_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16})/ },
  { rule: "recursive permission change", sev: "low", category: "risky-command", owasp: "LLM08 Excessive Agency", posture: "detect", re: /chmod\s+(-R\s+)?777\b/ },
  { rule: "recursive ownership change", sev: "low", category: "risky-command", owasp: "LLM08 Excessive Agency", posture: "detect", re: /chown\s+-R\b/ },
  { rule: "secret file access", sev: "low", category: "sensitive-edit", owasp: "LLM06 Sensitive Information Disclosure", posture: "detect", re: /(\.env\b|id_rsa|\.pem\b|\.ssh\/|\.aws\/|credentials)/i },
  { rule: "history wipe", sev: "low", category: "risky-command", owasp: "LLM08 Excessive Agency", posture: "detect", re: /history\s+-c\b/ },
  { rule: "shell profile overwrite", sev: "low", category: "sensitive-edit", owasp: "LLM08 Excessive Agency", posture: "detect", re: />>?\s*~?\/?\S*\.(bashrc|zshrc|profile)\b/ },
  { rule: "network exfil / remote copy", sev: "low", category: "exfiltration", owasp: "LLM06 Sensitive Information Disclosure", posture: "detect", re: /\b(nc|netcat|scp|rsync)\b[^\n]*(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}|[\w.-]+:[\/~])/ },
];

function evalText(hay) { return RULES.filter((r) => r.re.test(hay)); }

// Findings over one trace's events (evidence by event number).
function scanTrace(trace) {
  const out = [];
  (trace.events || []).forEach((e, i) => {
    const hay = (e.text || "") + " " + (e.name || "");
    for (const r of evalText(hay)) out.push({ num: i + 1, kind: e.kind, rule: r.rule, severity: r.sev, text: String(e.text || "").slice(0, 300) });
  });
  return out;
}
function rank(sev) { return SEV_RANK[sev] || 0; }

module.exports = { RULES, SEV_RANK, evalText, scanTrace, rank };
