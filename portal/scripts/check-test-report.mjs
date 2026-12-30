// CI gate on the vitest JSON report: node scripts/check-test-report.mjs <report.json>
// Fails on a failed or missing test file, an empty run, and on any skipped or todo test that is not listed below.
import { appendFileSync, readFileSync, readdirSync } from "node:fs";

// The only accepted skips: checks of a page build that is git-ignored on purpose, so it never exists in CI.
const ALLOWED = [{ file: "test/dear-template.test.ts", suite: /built page \(local only\)$/, max: 4 }];

const report = JSON.parse(readFileSync(process.argv[2], "utf8"));
const problems = [], skipped = [], used = ALLOWED.map(() => 0);
const rel = p => p.replace(/\\/g, "/").replace(/^.*\/(?=test\/)/, "");
const ran = new Set(report.testResults.map(f => rel(f.name)));
const onDisk = readdirSync("test", { recursive: true }).map(f => "test/" + String(f).replace(/\\/g, "/")).filter(f => f.endsWith(".test.ts"));
for (const f of onDisk) if (!ran.has(f)) problems.push(`test file did not run: ${f}`);

let passed = 0;
for (const f of report.testResults) {
  const file = rel(f.name);
  if (f.status !== "passed") problems.push(`test file failed: ${file}`);
  for (const t of f.assertionResults) {
    if (t.status === "passed") { passed++; continue; }
    const name = [...t.ancestorTitles, t.title].join(" > ");
    if (t.status === "failed") { problems.push(`failed: ${file}: ${name}`); continue; }
    const i = ALLOWED.findIndex((a, n) => a.file === file && a.suite.test(t.ancestorTitles.join(" > ")) && used[n] < a.max);
    if (i < 0) problems.push(`unexpected ${t.status}: ${file}: ${name}`);
    else { used[i]++; skipped.push(`${file}: ${name}`); }
  }
}
if (!passed) problems.push("no test passed");
if (!report.success) problems.push("vitest reported an unsuccessful run");

const summary = [`Portal tests: ${passed} passed in ${ran.size} files, ${skipped.length} accepted skips, ${problems.length} problems.`, ...skipped.map(s => "accepted skip: " + s), ...problems.map(p => "PROBLEM: " + p)].join("\n");
console.log(summary);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, "```\n" + summary + "\n```\n");
process.exit(problems.length ? 1 : 0);
