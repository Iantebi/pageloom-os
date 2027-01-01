// Classifies high/critical code scanning alerts. Anything that cannot be read is an error, never "clean".
// new: opened after the baseline. existing: older and not yet reviewed. falsePositive/accepted: reviewed and
// dismissed in GitHub. Output names categories only, because Actions logs of a public repository are public.
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

export const BASELINE = "2027-01-01T09:10:00Z"; // first analysis of main; do not move it to silence a finding
export const EXIT = { clean: 0, new: 1, unreadable: 2, existing: 3 };
const SEVERE = ["high", "critical"];

export function classify(alerts, baseline = BASELINE) {
  const out = { new: 0, existing: 0, falsePositive: 0, accepted: 0 };
  for (const a of alerts) {
    if (!a || !a.rule || !a.state || !a.created_at) throw new Error("unexpected alert shape");
    if (!SEVERE.includes(a.rule.security_severity_level)) continue;
    if (a.state === "dismissed") out[a.dismissed_reason === "false positive" ? "falsePositive" : "accepted"]++;
    else if (a.state === "open") out[Date.parse(a.created_at) > Date.parse(baseline) ? "new" : "existing"]++;
    else if (a.state !== "fixed") throw new Error("unexpected alert state");
  }
  return out;
}

export function evaluate(api, { repo, ref, sarifId }) {
  const base = `repos/${repo}/code-scanning`;
  if (sarifId !== undefined && api(`${base}/sarifs/${sarifId || "missing"}`)?.processing_status !== "complete")
    throw new Error("analysis results are not processed");
  const analyses = api(`${base}/analyses?ref=${ref}&per_page=1`);
  if (!Array.isArray(analyses) || !analyses.length) throw new Error("no analysis exists for this ref");
  const pages = api(`${base}/alerts?ref=${ref}&per_page=100`, true);
  if (!Array.isArray(pages) || !pages.every(Array.isArray)) throw new Error("unexpected answer");
  const counts = classify(pages.flat());
  const code = counts.new ? EXIT.new : counts.existing ? EXIT.existing : EXIT.clean;
  return { counts, code };
}

const gh = (path, paginate = false) =>
  JSON.parse(execFileSync("gh", ["api", ...(paginate ? ["--paginate", "--slurp"] : []), path], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"], timeout: 60_000 }));

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const showCounts = process.argv.includes("--counts"); // private report only
  try {
    const { counts, code } = evaluate(gh, { repo: process.env.GITHUB_REPOSITORY ?? "Iantebi/pageloom-os", ref: process.env.GITHUB_REF ?? "refs/heads/main", sarifId: process.env.SARIF_ID });
    if (counts.new) console.log("::error title=New code scanning alerts::high or critical alerts appeared since the baseline; see the Security tab");
    if (counts.existing) console.log("::error title=Unreviewed code scanning alerts::known high or critical alerts are not reviewed yet; see the Security tab");
    if (code === EXIT.clean) console.log("code scanning: no open high or critical alerts");
    if (showCounts) console.log(`new=${counts.new} existing=${counts.existing} false-positive=${counts.falsePositive} accepted=${counts.accepted}`);
    process.exitCode = code;
  } catch {
    console.log("::error title=Code scanning unreadable::the alerts could not be read, so this check fails");
    process.exitCode = EXIT.unreadable;
  }
}
