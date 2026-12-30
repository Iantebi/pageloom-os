// CI gate: no credentials and no personal e-mail addresses in the tracked portal files. Prints file and line only, never the matched value.
// usage (from portal/): node scripts/privacy-scan.mjs [folder]
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const dir = process.argv[2] ?? ".";
const RULES = [
  ["private key", /-----BEGIN [A-Z ]*PRIVATE KEY-----(?:\s|\\[rn])*[A-Za-z0-9+/]{40}/], // real line breaks, or escaped ones inside JSON
  ["service account key", /"private_key_id"\s*:\s*"[a-f0-9]{20,}"/],
  ["access token", /\b(ghp_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{60,}|sk-[A-Za-z0-9_-]{32,}|xox[bpa]-[A-Za-z0-9-]{20,}|ya29\.[A-Za-z0-9_-]{40,})/],
  ["personal e-mail", /[A-Za-z0-9._%+-]+@(gmail|icloud|hotmail|outlook|yahoo|walla)\.(com|co\.il)\b/i],
];
let found = 0, files = 0;
for (const f of execFileSync("git", ["ls-files", "-z"], { cwd: dir, encoding: "utf8" }).split("\0").filter(Boolean)) {
  if (/\.(png|jpe?g|webp|woff2?|ico|pdf)$/i.test(f) || f.endsWith("package-lock.json")) continue;
  const text = readFileSync(join(dir, f), "utf8"); // an unreadable tracked file fails the gate rather than passing unread
  files++;
  for (const [name, re] of RULES) for (const m of text.matchAll(new RegExp(re.source, re.flags + "g"))) { console.log(`FOUND ${name}: ${f}:${text.slice(0, m.index).split("\n").length}`); found++; }
}
if (!files) { console.error("PRIVACY SCAN: nothing was scanned"); process.exit(1); }
console.log(`privacy scan: ${files} files, ${found} finding(s)`);
process.exit(found ? 1 : 0);
