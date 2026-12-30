// Read-only health check: plain GET requests to public addresses. No sign-in, no customer data, nothing written. Exit 1 if anything is wrong.
// usage: node scripts/health-check.mjs --portal https://portal.pageloom.co.il [--gate https://<review copy>] [--site https://<public site> --app <source app id>]
import { parseArgs } from "node:util";

let v;
try { v = parseArgs({ options: { portal: { type: "string" }, gate: { type: "string" }, site: { type: "string" }, app: { type: "string" } }, strict: true }).values; }
catch (e) { console.error(e.message); process.exit(2); }
if (!v.portal) { console.error("usage: --portal <url> [--gate <url>] [--site <url> --app <id>]"); process.exit(2); }

let failed = 0;
async function check(name, url, test) {
  try {
    const r = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(10_000), headers: { accept: "text/html,*/*" } }), body = await r.text();
    const problem = test(r, body);
    console.log(`${problem ? "FAIL" : "PASS"}  ${name}${problem ? ": " + problem : ""}`); if (problem) failed++;
  } catch (e) { console.log(`FAIL  ${name}: ${e.name}`); failed++; }
}
const status = want => r => r.status === want ? "" : `status ${r.status}, expected ${want}`;
const ok = (needle, what) => (r, b) => r.status !== 200 ? `status ${r.status}` : b.includes(needle) ? "" : `${what} is missing`;
const p = v.portal.replace(/\/$/, "");

await check("portal page", `${p}/`, ok("<", "content"));
await check("portal config", `${p}/config.json`, ok("{", "JSON"));
await check("review loader", `${p}/feedback/loader.js`, ok("pl-review", "loader code"));
await check("review overlay", `${p}/feedback/overlay.js`, status(200));
await check("API refuses a visitor who is not signed in", `${p}/api/me`, status(401));
await check("feedback refuses a visitor who is not signed in", `${p}/api/tenants/health-check/sites/main/feedback`, status(401));
if (v.gate) {
  const g = v.gate.replace(/\/$/, "");
  await check("review copy is closed without a session", `${g}/`, (r, b) => r.status !== 401 ? `status ${r.status}, expected 401` : b.includes("/assets/") ? "page content is visible" : "");
  await check("review copy hides its identity file", `${g}/.site-identity.json`, r => r.status >= 400 ? "" : `status ${r.status}`);
}
if (v.site) await check("public website is the expected app", v.site, ok(v.app ?? "<", "the expected app id"));
console.log(failed ? `${failed} check(s) FAILED` : "all checks passed");
process.exit(failed ? 1 : 0);
