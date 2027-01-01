// Scanner signature age rules (pure; no SDKs). Used by the image self-test, the daily check build and the unit tests.
// Run: node deploy/scan-age.mjs <file>   where <file> holds one line of image tags per SERVING revision.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const MAX_AGE_DAYS_DEPLOYED = 8;
export const MAX_AGE_HOURS_AT_BUILD = 48;

const DAY = 86_400_000;

/** clamd VERSION reply "ClamAV 1.0.9/27863/Thu Dec 31 08:23:43 2026" -> date of the LOADED daily database (container clock is UTC). */
export function parseClamdSignatureDate(reply) {
  const m = /^ClamAV [^/]+\/\d+\/(.+)$/.exec(String(reply).replace(/\0/g, "").trim());
  const date = m ? new Date(`${m[1]} UTC`) : null;
  if (!date || Number.isNaN(date.getTime())) throw new Error("no signature date in clamd VERSION reply");
  return date;
}

/** A freshly built image must carry a daily database from the last 48 hours. */
export function assertFreshAtBuild(date, now = new Date()) {
  const hours = (now.getTime() - date.getTime()) / 3_600_000;
  if (!(Math.abs(hours) <= MAX_AGE_HOURS_AT_BUILD)) {
    throw new Error(`signatures dated ${date.toISOString()} are not from the last ${MAX_AGE_HOURS_AT_BUILD} hours`);
  }
}

export const dateStamp = date => date.toISOString().slice(0, 10).replace(/-/g, "");

/** Age in whole days from the newest `sig-YYYYMMDD` tag, or null when there is none (unknown age is treated as stale). */
export function ageDaysFromTags(tags, now = new Date()) {
  const ages = [...String(tags).matchAll(/(?:^|[,;\s])sig-(\d{4})(\d{2})(\d{2})(?=$|[-,;\s])/g)]
    .map(([, y, m, d]) => Math.floor((now.getTime() - Date.UTC(+y, +m - 1, +d)) / DAY));
  return ages.length ? Math.min(...ages) : null;
}

/** Every serving revision must be fresh; no serving revision at all is also a failure. */
export function checkServing(lines, now = new Date()) {
  const ages = lines.map(l => ageDaysFromTags(l, now));
  const ok = ages.length > 0 && ages.every(a => a !== null && a <= MAX_AGE_DAYS_DEPLOYED);
  return { ok, ages };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const lines = readFileSync(process.argv[2], "utf8").split("\n").slice(0, -1); // the file ends with a newline
  const { ok, ages } = checkServing(lines);
  console.log(`serving revisions: ${ages.length}; signature age in days: ${ages.map(a => a ?? "unknown").join(", ") || "none"}`);
  if (!ok) { console.error(`STALE: scanner signatures are older than ${MAX_AGE_DAYS_DEPLOYED} days or their date is unknown`); process.exit(1); }
  console.log("FRESH");
}
