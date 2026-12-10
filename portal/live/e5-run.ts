/**
 * E5 pilot check: a client's whole journey on the DEPLOYED system with two dummy clients, through https://pageloom-portal-pilot.web.app only.
 * Usage, after the temporary service account and the isolated login exist (same package as E3-C; no impersonation of portal-api is needed):
 *   $env:PORTAL_LIVE_PILOT = "pageloom-portal-pilot"
 *   node node_modules/tsx/dist/cli.mjs live/e5-run.ts --credentials "<absolute path to the isolated application_default_credentials.json>" --api-key <public web API key>
 *
 * Order (each step must pass before the next starts):
 *   1. guard.ts      OFFLINE: same guard as the earlier live checks (explicit isolated impersonation file, pilot only, no emulator ...)
 *   2. identity      Google confirms the token belongs to portal-livecheck
 *   3. precheck      Firestore and the three pilot buckets (every version) must be EMPTY
 *   4. checks        e5-checks.ts: admin with MFA, two clients, text edit, upload through the real scanner, preview, publish, isolation
 *   5. cleanup       journaled and resumable: every object generation under the run's tenants in the three pilot buckets, Firestore, Auth
 * Exit codes: 0 all passed and cleanup verified; 1 a check or cleanup failed (or something not tested); 2 refused; 4 silent end; 5 watchdog.
 */
import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { guardCompletion, startWatchdog } from "./completion.js";
import { PILOT_PROJECT, RefusalError, assertLiveGuard, defaultAdcPaths, parseArgs } from "./guard.js";
import { DEFAULT_JOURNAL_DIR, assertNoUnfinishedRuns } from "./manifest.js";

const WEB = "https://pageloom-portal-pilot.web.app";
const markDone = guardCompletion("live-e5");
let stopWatchdog = () => {};

async function main(): Promise<number> {
  const args = parseArgs(process.argv.slice(2));
  const { credentialsPath, apiKey } = assertLiveGuard({ env: process.env, credentialsPath: args.credentials, apiKey: args.apiKey ?? process.env.PORTAL_LIVE_API_KEY, defaultAdcPaths: defaultAdcPaths() });
  const resumeId = args.resumeCleanup ?? args.cleanupRun;
  stopWatchdog = startWatchdog((Number.isFinite(args.maxMinutes) && args.maxMinutes! > 0 ? args.maxMinutes! : 25) * 60_000, "live-e5");
  const journalDir = resolve(args.journalDir ?? DEFAULT_JOURNAL_DIR);
  mkdirSync(journalDir, { recursive: true });
  if (!resumeId) assertNoUnfinishedRuns(journalDir);
  console.log(`[guard]    OK - offline checks passed; no network used so far (journal: ${journalDir})`);

  process.env.GOOGLE_APPLICATION_CREDENTIALS = credentialsPath; process.env.GCLOUD_PROJECT = PILOT_PROJECT; delete process.env.GOOGLE_CLOUD_QUOTA_PROJECT;
  const { assertTokenIdentity } = await import("./identity.js");
  await assertTokenIdentity(credentialsPath);
  console.log("[identity] OK - Google confirms portal-livecheck (no Firestore/Auth/Storage data call made before this point)");

  const { auth, db } = await import("../src/firebase.js");
  const { getStorage } = await import("firebase-admin/storage");
  const { RunManifest, assertDbEmpty, cleanupRun, loadForResume } = await import("./manifest.js");
  const { bucketsEmptyProblems, cleanupObjects } = await import("./storage-cleanup.js");
  const admin = ((n: string) => getStorage().bucket(n)) as never as import("./storage-cleanup.js").BucketOf;

  const finish = async (m: InstanceType<typeof RunManifest>, label: string) => {
    console.log(`[${label}] deleting only what this run created (pilot buckets: every generation; Firestore; Auth). ...`);
    const objects = await cleanupObjects(m, admin), report = await cleanupRun(m, auth, db, { requireEmptyDb: true });
    const final = await bucketsEmptyProblems(admin).catch(e => [`bucket verification: ${(e as Error).message.slice(0, 100)}`]);
    const problems = [...objects.problems, ...report.problems, ...final];
    m.status = problems.length ? "partial" : "cleaned"; m.save();
    console.log(`[${label}] objects ${objects.deleted}, users ${report.deletedUsers}, tenants ${report.deletedTenants}, members ${report.deletedMembers}, audit ${report.deletedAudit}, rate limits ${report.deletedRateLimits}; problems: ${problems.length ? problems.join(" | ") : "none"}`);
    console.log(`[${label}] status: ${m.status}${m.status === "cleaned" ? "" : ` - NOT complete. Resume with: --resume-cleanup ${m.runId}`}`);
    return problems.length;
  };

  if (resumeId) {
    const m = await loadForResume(resumeId, journalDir, auth, db);
    console.log(`[resume]   run ${m.runId}: ${m.uids.size} user(s), ${m.tenantIds.size} tenant(s) known; ${m.done.size} step(s) already done`);
    return (await finish(m, "resume")) ? 1 : 0;
  }

  await assertDbEmpty(db);
  const notEmpty = await bucketsEmptyProblems(admin); if (notEmpty.length) throw new Error(`precheck failed: ${notEmpty.join("; ")}`);
  console.log("[precheck] OK - Firestore and the three pilot buckets (every version) are empty");

  const { runE5Checks } = await import("./e5-checks.js");
  const runId = randomBytes(5).toString("hex"), manifest = new RunManifest(runId, join(journalDir, `${runId}.json`));
  manifest.save(); // the journal exists on disk BEFORE anything is created
  console.log(`[run]      id ${runId}; everything created is named ${manifest.prefix}-*`);
  let out: Awaited<ReturnType<typeof runE5Checks>> = { results: [], observed: [], accounts: [] }, failedRun = false;
  try {
    out = await runE5Checks({ endpoints: { identity: "https://identitytoolkit.googleapis.com", securetoken: "https://securetoken.googleapis.com", apiKey }, manifest, auth, db, log: l => console.log(l), admin, web: WEB });
  } catch (e) { failedRun = true; console.error(`[run]      aborted: ${(e as Error).message.slice(0, 200)}`); if (process.env.PORTAL_LIVE_DEBUG) console.error(((e as Error).stack ?? "").split(String.fromCharCode(10)).slice(0, 10).join(String.fromCharCode(10))); }
  // --keep-on-pass: when EVERY check passed, stop before the cleanup so a person can try the portal in a browser with the dummy clients.
  // A failed or aborted run is always cleaned up immediately. The held run stays "running" in the journal (it blocks new runs) until
  // it is cleaned with --resume-cleanup <id>.
  const allPassed = !failedRun && out.results.length > 0 && out.results.every(r => r.ok);
  if (args.keepOnPass && allPassed) {
    const file = join(journalDir, `${runId}-browser-test-accounts.txt`);
    // One value per line, nothing else on the line: select a line (triple-click) and paste it as it is.
    const lines = ["PageLoom pilot - DUMMY client logins for the browser check (run " + runId + ")", "Sign in at: " + WEB, ""];
    for (const a of out.accounts) lines.push(`${a.label}`, "  email:", `${a.email}`, "  password:", `${a.password}`, "  public site id:", `${a.publicId ?? ""}`, "");
    lines.push("Cleanup (deletes everything of this run): node node_modules/tsx/dist/cli.mjs live/e5-run.ts --resume-cleanup " + runId + " (credentials and api-key as for the run)");
    writeFileSync(file, lines.join("\r\n"), { mode: 0o600 });
    console.log(`[hold]     all checks passed; cleanup NOT run yet. Dummy client logins: ${file}`);
    console.log(`[hold]     later: --resume-cleanup ${runId}`);
  } else if (await finish(manifest, "cleanup")) failedRun = true;
  for (const o of out.observed) console.log(`  observed: ${o}`);
  const passed = out.results.filter(r => r.ok), notTested = out.results.filter(r => r.status === "not-tested"), failed = out.results.filter(r => !r.ok && r.status !== "not-tested");
  console.log(`[result]   ${passed.length} passed, ${failed.length} failed, ${notTested.length} not tested (of ${out.results.length})${failedRun ? "; RUN OR CLEANUP PROBLEM" : ""}`);
  return failed.length || failedRun || notTested.length ? 1 : 0;
}

main().then(code => { stopWatchdog(); markDone(); process.exitCode = code; }, e => {
  stopWatchdog(); markDone();
  if (e instanceof RefusalError) { console.error(`REFUSED [${e.code}]: ${e.message}`); process.exitCode = 2; }
  else { console.error(`ERROR: ${(e as Error).message.slice(0, 300)}`); process.exitCode = 1; }
});
