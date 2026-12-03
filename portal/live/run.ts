/**
 * E1-LIVE check. Usage (after the temporary service account and the isolated login exist):
 *   $env:PORTAL_LIVE_PILOT = "pageloom-portal-pilot"
 *   npm --prefix portal run live-check -- --credentials "<absolute path to the isolated application_default_credentials.json>" --api-key <public web API key>
 *
 * Order of operations (each step must pass before the next one starts):
 *   1. guard.ts      OFFLINE: explicit credentials file, impersonation of portal-livecheck, not the default ADC, no emulator, pilot project only
 *   2. identity.ts   FIRST cloud call: Google confirms the token belongs to portal-livecheck@pageloom-portal-pilot
 *   3. precheck      the pilot database must be EMPTY
 *   4. checks        MFA (real TOTP), customer separation, session revocation - dummy users/tenants named livecheck-<run>-*
 *   5. cleanup       deletes only what this run created (manifest), then verifies nothing is left
 * Exit codes: 0 all checks passed and cleanup verified; 1 a check or cleanup failed; 2 refused by the guard/identity check.
 */
import { randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { guardCompletion, startWatchdog } from "./completion.js";
import { PILOT_PROJECT, RefusalError, assertLiveGuard, defaultAdcPaths, parseArgs } from "./guard.js";
import { DEFAULT_JOURNAL_DIR, assertNoUnfinishedRuns } from "./manifest.js";

const markDone = guardCompletion("live-check"); // a silent end without a result becomes exit code 4
let stopWatchdog = () => {};

async function main(): Promise<number> {
  const args = parseArgs(process.argv.slice(2));
  const { credentialsPath, apiKey } = assertLiveGuard({ env: process.env, credentialsPath: args.credentials, apiKey: args.apiKey ?? process.env.PORTAL_LIVE_API_KEY, defaultAdcPaths: defaultAdcPaths() });
  const resumeId = args.resumeCleanup ?? args.cleanupRun;
  stopWatchdog = startWatchdog((Number.isFinite(args.maxMinutes) && args.maxMinutes! > 0 ? args.maxMinutes! : 10) * 60_000, "live-check"); // hard limit; exit code 5
  const journalDir = resolve(args.journalDir ?? DEFAULT_JOURNAL_DIR);
  mkdirSync(journalDir, { recursive: true });
  if (!resumeId) assertNoUnfinishedRuns(journalDir); // OFFLINE: a new run may not start on top of an unfinished one
  console.log(`[guard]    OK - offline checks passed; no network used so far (journal: ${journalDir})`);

  process.env.GOOGLE_APPLICATION_CREDENTIALS = credentialsPath; // the explicit file, nothing implicit
  process.env.GCLOUD_PROJECT = PILOT_PROJECT;
  delete process.env.GOOGLE_CLOUD_QUOTA_PROJECT;

  const { assertTokenIdentity } = await import("./identity.js");
  await assertTokenIdentity(credentialsPath);
  console.log("[identity] OK - Google confirms the token belongs to portal-livecheck (no Firestore/Auth call made before this point)");

  const { auth, db } = await import("../src/firebase.js");
  const { RunManifest, assertDbEmpty, cleanupRun, loadForResume } = await import("./manifest.js");
  if (resumeId) {
    const m = await loadForResume(resumeId, journalDir, auth, db);
    console.log(`[resume]   run ${m.runId}: ${m.uids.size} user(s), ${m.tenantIds.size} tenant(s) known; ${m.done.size} step(s) already done; window starts ${m.startedAt.toISOString()}`);
    const report = await cleanupRun(m, auth, db, { requireEmptyDb: true });
    console.log(`[resume]   users ${report.deletedUsers}, tenants ${report.deletedTenants}, members ${report.deletedMembers}, audit ${report.deletedAudit}, rate limits ${report.deletedRateLimits}; steps done ${report.stepsDone}, failed ${report.stepsFailed}; problems: ${report.problems.length ? report.problems.join(" | ") : "none"}`);
    console.log(`[resume]   status: ${m.status}${m.status === "cleaned" ? "" : ` - run the same command again: --resume-cleanup ${m.runId}`}`);
    return report.problems.length ? 1 : 0;
  }
  const { runChecks } = await import("./checks.js");
  await assertDbEmpty(db);
  console.log("[precheck] OK - the pilot database is empty");

  const runId = randomBytes(5).toString("hex");
  const manifest = new RunManifest(runId, join(journalDir, `${runId}.json`));
  manifest.save(); // the journal exists on disk BEFORE anything is created in the cloud
  console.log(`[run]      id ${manifest.runId}; everything created is named ${manifest.prefix}-*`);
  let results: Awaited<ReturnType<typeof runChecks>> = [], failedRun = false;
  try {
    results = await runChecks({ projectId: PILOT_PROJECT, endpoints: { identity: "https://identitytoolkit.googleapis.com", securetoken: "https://securetoken.googleapis.com", apiKey }, firestoreRest: "https://firestore.googleapis.com/v1", mfa: true, strictRefresh: true, manifest, auth, db, log: l => console.log(l) });
  } catch (e) { failedRun = true; console.error(`[run]      aborted: ${(e as Error).message.slice(0, 200)}`); }
  finally {
    console.log("[cleanup]  deleting only what this run created ...");
    const report = await cleanupRun(manifest, auth, db, { requireEmptyDb: true });
    console.log(`[cleanup]  users ${report.deletedUsers}, tenants ${report.deletedTenants}, members ${report.deletedMembers}, audit ${report.deletedAudit}, rate limits ${report.deletedRateLimits}; problems: ${report.problems.length ? report.problems.join(" | ") : "none"}`);
    console.log(`[cleanup]  status: ${manifest.status}${manifest.status === "cleaned" ? "" : ` - NOT complete. Resume with: --resume-cleanup ${manifest.runId}`}`);
    if (report.problems.length) failedRun = true;
  }
  const failed = results.filter(r => !r.ok);
  console.log(`[result]   ${results.length - failed.length}/${results.length} checks passed${failedRun ? "; RUN OR CLEANUP PROBLEM" : ""}`);
  return failed.length || failedRun ? 1 : 0;
}

main().then(code => { stopWatchdog(); markDone(); process.exitCode = code; }, e => {
  stopWatchdog(); markDone();
  if (e instanceof RefusalError) { console.error(`REFUSED [${e.code}]: ${e.message}`); process.exitCode = 2; }
  else { console.error(`ERROR: ${(e as Error).message.slice(0, 300)}`); process.exitCode = 1; }
});
