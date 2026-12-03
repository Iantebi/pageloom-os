/**
 * E2-LIVE check (storage). Usage, after the temporary service account and the isolated login exist:
 *   $env:PORTAL_LIVE_PILOT = "pageloom-portal-pilot"
 *   node node_modules/tsx/dist/cli.mjs live/storage-run.ts --credentials "<absolute path to the isolated application_default_credentials.json>" --api-key <public web API key>
 *
 * Order (each step must pass before the next starts):
 *   1. guard.ts      OFFLINE: same guard as the first live check (explicit isolated impersonation file, pilot only, no emulator ...)
 *   2. identity      Google confirms the token of portal-livecheck, THEN of portal-api and portal-scan (acting as them via IAM)
 *   3. precheck      Firestore, Auth users and all three buckets (every version) must be EMPTY
 *   4. checks        signed uploads + size enforcement, direct access, tenant separation, service-account boundaries
 *   5. cleanup       journaled, resumable: every object generation under the run's own tenant prefixes, then Firestore/Auth
 * Exit codes: 0 all passed and cleanup verified; 1 a check or cleanup failed; 2 refused; 4 ended silently; 5 watchdog.
 */
import { randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { guardCompletion, startWatchdog } from "./completion.js";
import { PILOT_PROJECT, RefusalError, assertLiveGuard, defaultAdcPaths, parseArgs } from "./guard.js";
import { DEFAULT_JOURNAL_DIR, assertNoUnfinishedRuns } from "./manifest.js";

const markDone = guardCompletion("live-storage");
let stopWatchdog = () => {};

async function main(): Promise<number> {
  const args = parseArgs(process.argv.slice(2));
  const { credentialsPath, apiKey } = assertLiveGuard({ env: process.env, credentialsPath: args.credentials, apiKey: args.apiKey ?? process.env.PORTAL_LIVE_API_KEY, defaultAdcPaths: defaultAdcPaths() });
  const resumeId = args.resumeCleanup ?? args.cleanupRun;
  stopWatchdog = startWatchdog((Number.isFinite(args.maxMinutes) && args.maxMinutes! > 0 ? args.maxMinutes! : 15) * 60_000, "live-storage");
  const journalDir = resolve(args.journalDir ?? DEFAULT_JOURNAL_DIR);
  mkdirSync(journalDir, { recursive: true });
  if (!resumeId) assertNoUnfinishedRuns(journalDir);
  console.log(`[guard]    OK - offline checks passed; no network used so far (journal: ${journalDir})`);

  process.env.GOOGLE_APPLICATION_CREDENTIALS = credentialsPath; process.env.GCLOUD_PROJECT = PILOT_PROJECT; delete process.env.GOOGLE_CLOUD_QUOTA_PROJECT;

  const { assertTokenIdentity, impersonate, assertImpersonatedIdentity, storageAs, API_SA, SCAN_SA } = await import("./identity.js");
  await assertTokenIdentity(credentialsPath);
  const apiClient = await impersonate(credentialsPath, API_SA), scanClient = await impersonate(credentialsPath, SCAN_SA);
  await assertImpersonatedIdentity(apiClient, API_SA); await assertImpersonatedIdentity(scanClient, SCAN_SA);
  console.log("[identity] OK - Google confirms portal-livecheck, portal-api and portal-scan (no Firestore/Auth/Storage data call made before this point)");

  const { auth, db } = await import("../src/firebase.js");
  const { getStorage } = await import("firebase-admin/storage");
  const { RunManifest, assertDbEmpty, cleanupRun, loadForResume } = await import("./manifest.js");
  const { bucketsEmptyProblems, cleanupObjects } = await import("./storage-cleanup.js");
  const admin = ((n: string) => getStorage().bucket(n)) as never as import("./storage-cleanup.js").BucketOf;
  const apiStorage = await storageAs(apiClient, API_SA), scanStorage = await storageAs(scanClient, SCAN_SA);
  const asApi = ((n: string) => apiStorage.bucket(n)) as never as typeof admin, asScan = ((n: string) => scanStorage.bucket(n)) as never as typeof admin;

  const finish = async (m: InstanceType<typeof RunManifest>, label: string) => {
    console.log(`[${label}] deleting only what this run created (objects: every generation; then Firestore and Auth) ...`);
    const objects = await cleanupObjects(m, admin), report = await cleanupRun(m, auth, db, { requireEmptyDb: true });
    const final = await bucketsEmptyProblems(admin).catch(e => [`bucket verification: ${(e as Error).message.slice(0, 100)}`]);
    const problems = [...objects.problems, ...report.problems, ...final];
    if (problems.length) m.status = "partial"; else m.status = "cleaned"; m.save();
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
  console.log("[precheck] OK - Firestore and all three buckets (every version) are empty");

  const { runStorageChecks } = await import("./storage-checks.js");
  const runId = randomBytes(5).toString("hex"), manifest = new RunManifest(runId, join(journalDir, `${runId}.json`));
  manifest.save(); // the journal exists on disk BEFORE anything is created
  console.log(`[run]      id ${runId}; everything created is named ${manifest.prefix}-*`);
  let results: Awaited<ReturnType<typeof runStorageChecks>> = [], failedRun = false;
  try {
    results = await runStorageChecks({ projectId: PILOT_PROJECT, endpoints: { identity: "https://identitytoolkit.googleapis.com", securetoken: "https://securetoken.googleapis.com", apiKey }, manifest, auth, db, log: l => console.log(l), admin, asApi, asScan });
  } catch (e) { failedRun = true; console.error(`[run]      aborted: ${(e as Error).message.slice(0, 200)}`); if (process.env.PORTAL_LIVE_DEBUG) console.error(((e as Error).stack ?? "").split(String.fromCharCode(10)).slice(0, 12).join(String.fromCharCode(10))); }
  finally { if (await finish(manifest, "cleanup")) failedRun = true; }
  const failed = results.filter(r => !r.ok);
  console.log(`[result]   ${results.length - failed.length}/${results.length} checks passed${failedRun ? "; RUN OR CLEANUP PROBLEM" : ""}`);
  return failed.length || failedRun ? 1 : 0;
}

main().then(code => { stopWatchdog(); markDone(); process.exitCode = code; }, e => {
  stopWatchdog(); markDone();
  if (e instanceof RefusalError) { console.error(`REFUSED [${e.code}]: ${e.message}`); process.exitCode = 2; }
  else { console.error(`ERROR: ${(e as Error).message.slice(0, 300)}`); process.exitCode = 1; }
});
