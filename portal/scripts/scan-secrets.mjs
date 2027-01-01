#!/usr/bin/env node
// Dependency-free secret scanner for CI. Fails (exit 1) if the portal tree contains anything that looks
// like a real credential. Test/demo credentials are allow-listed by exact value only.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const RULES = [
  ["private key block", /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----/],
  ["Google API key", /AIza[0-9A-Za-z_-]{35}/],
  ["GitHub token", /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,}\b|github_pat_[A-Za-z0-9_]{50,}/],
  ["AWS access key", /\bAKIA[0-9A-Z]{16}\b/],
  ["Slack token", /\bxox[abprs]-[A-Za-z0-9-]{10,}/],
  ["API secret key", /\bsk-[A-Za-z0-9_-]{32,}\b/],
  ["service-account JSON", /"private_key_id"\s*:\s*"[0-9a-f]{20,}"/],
  ["hard-coded password", /\b(?:password|passwd|secret|token)\s*[:=]\s*["'][^"'\s]{12,}["']/i],
];
const ALLOWED = /Dummy-pass-123!|New-pass-456!|secret-token-value|"DISCOVERY_GATEWAY_SECRET"/g; // test-only dummy values and one secret NAME; only the value is ignored, not its line
const SKIP = new Set(["node_modules", ".git", "dist", "coverage"]);

export function scanText(text) {
  const findings = [];
  text.split(/\r?\n/).forEach((line, i) => {
    const rest = line.replace(ALLOWED, "");
    for (const [name, re] of RULES) if (re.test(rest)) findings.push({ line: i + 1, rule: name });
  });
  return findings;
}

export function scanDir(root) {
  const out = [];
  const walk = d => { for (const n of readdirSync(d)) { if (SKIP.has(n)) continue; const p = join(d, n); if (statSync(p).isDirectory()) walk(p); else { const b = readFileSync(p); const wide = b[0] === 0xff && b[1] === 0xfe; if (wide || !b.subarray(0, 8000).includes(0)) for (const f of scanText(b.toString(wide ? "utf16le" : "utf8"))) out.push({ file: relative(root, p), ...f }); } } }; // every non-binary file, whatever its name
  walk(root);
  return out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = process.argv[2] ?? fileURLToPath(new URL("../", import.meta.url));
  if (!readdirSync(root).some(n => !SKIP.has(n))) { console.error("secret scan: nothing to read"); process.exit(1); }
  const f = scanDir(root);
  if (f.length) { for (const x of f) console.error(`SECRET? ${x.file}:${x.line} (${x.rule})`); process.exit(1); }
  console.log("secret scan: clean");
}
