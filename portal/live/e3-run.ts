/**
 * E3-C check (deployed system). Usage, after the temporary service account and the isolated login exist:
 *   $env:PORTAL_LIVE_PILOT = "pageloom-portal-pilot"
 *   node node_modules/tsx/dist/cli.mjs live/e3-run.ts --credentials "<absolute path to the isolated application_default_credentials.json>" --api-key <public web API key>
 *
 * Order (each step must pass before the next starts):
 *   1. guard.ts      OFFLINE: same guard as the earlier live checks (explicit isolated impersonation file, pilot only, no emulator ...)
 *   2. identity      Google confirms the token belongs to portal-livecheck
 *   3. precheck      Firestore and all three buckets (every version) must be EMPTY
 *   4. checks        e3-checks.ts: through https://pageloom-portal-pilot.web.app only; one temporary IAM change (portal-api invoker on portal-scan)
 *   5. cleanup       journaled and resumable: invoker restored + verified, every object generation under the run's tenants, Firestore, Auth
 * Exit codes: 0 all passed and cleanup verified; 1 a check or cleanup failed (or something not tested); 2 refused; 4 silent end; 5 watchdog.
 */
import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { guardCompletion, startWatchdog } from "./completion.js";
import { PILOT_PROJECT, RefusalError, assertLiveGuard, defaultAdcPaths, parseArgs } from "./guard.js";
import { DEFAULT_JOURNAL_DIR, assertNoUnfinishedRuns } from "./manifest.js";

export const WEB = "https://pageloom-portal-pilot.web.app";
export const DIRECT = "https://portal-api-727079433907.europe-west1.run.app";
export const SCAN = "https://portal-scan-727079433907.europe-west1.run.app";
const SCOPES = ["https://www.googleapis.com/auth/cloud-platform", "https://www.googleapis.com/auth/userinfo.email"];

const markDone = guardCompletion("live-e3");
let stopWatchdog = () => {};

async function main(): Promise<number> {
  const args = parseArgs(process.argv.slice(2));
  const { credentialsPath, apiKey } = assertLiveGuard({ env: process.env, credentialsPath: args.credentials, apiKey: args.apiKey ?? process.env.PORTAL_LIVE_API_KEY, defaultAdcPaths: defaultAdcPaths() });
  const resumeId = args.resumeCleanup ?? args.cleanupRun;
  stopWatchdog = startWatchdog((Number.isFinite(args.maxMinutes) && args.maxMinutes! > 0 ? args.maxMinutes! : 25) * 60_000, "live-e3");
  const journalDir = resolve(args.journalDir ?? DEFAULT_JOURNAL_DIR);
  mkdirSync(journalDir, { recursive: true });
  if (!resumeId) assertNoUnfinishedRuns(journalDir);
  console.log(`[guard]    OK - offline checks passed; no network used so far (journal: ${journalDir})`);

  process.env.GOOGLE_APPLICATION_CREDENTIALS = credentialsPath; process.env.GCLOUD_PROJECT = PILOT_PROJECT; delete process.env.GOOGLE_CLOUD_QUOTA_PROJECT;
  const { assertTokenIdentity } = await import("./identity.js");
  await assertTokenIdentity(credentialsPath);
  console.log("[identity] OK - Google confirms the token belongs to portal-livecheck (no Firestore/Auth/Storage data call made before this point)");

  const { auth, db } = await import("../src/firebase.js");
  const { getStorage } = await import("firebase-admin/storage");
  const { GoogleAuth } = await import("google-auth-library");
  const { RunManifest, assertDbEmpty, cleanupRun, loadForResume } = await import("./manifest.js");
  const { bucketsEmptyProblems, cleanupObjects } = await import("./storage-cleanup.js");
  const { scanInvoker } = await import("./e3-run-api.js");
  const admin = ((n: string) => getStorage().bucket(n)) as never as import("./storage-cleanup.js").BucketOf;
  const gauth = new GoogleAuth({ keyFilename: credentialsPath, scopes: SCOPES });
  const invoker = scanInvoker((await gauth.getClient()) as never);

  const finish = async (m: InstanceType<typeof RunManifest>, label: string) => {
    console.log(`[${label}] restoring the invoker permission (if needed), then deleting only what this run created ...`);
    const problems: string[] = [];
    try { const changed = await invoker.ensure(true); if (changed) console.log(`[${label}] the portal-api invoker binding on portal-scan was missing and has been RESTORED`); if (!(await invoker.present())) problems.push("invoker binding NOT present after restore"); }
    catch (e) { problems.push(`invoker restore: ${(e as Error).message.slice(0, 100)}`); }
    const objects = await cleanupObjects(m, admin), report = await cleanupRun(m, auth, db, { requireEmptyDb: true });
    const final = await bucketsEmptyProblems(admin).catch(e => [`bucket verification: ${(e as Error).message.slice(0, 100)}`]);
    problems.push(...objects.problems, ...report.problems, ...final);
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
  if (!(await invoker.present())) throw new Error("precheck failed: portal-api does not hold the invoker permission on portal-scan (expected state before the run)");
  console.log("[precheck] OK - Firestore and all three buckets (every version) are empty; the portal-api invoker binding is in place");

  const { runE3Checks } = await import("./e3-checks.js");
  const runId = randomBytes(5).toString("hex"), manifest = new RunManifest(runId, join(journalDir, `${runId}.json`));
  manifest.save(); // the journal exists on disk BEFORE anything is created
  console.log(`[run]      id ${runId}; everything created is named ${manifest.prefix}-*`);
  let out: Awaited<ReturnType<typeof runE3Checks>> = { results: [], observed: [] }, failedRun = false;
  const livecheckScanToken = async () => { try { const c = await gauth.getIdTokenClient(SCAN); return await (c as unknown as { idTokenProvider: { fetchIdToken(a: string): Promise<string> } }).idTokenProvider.fetchIdToken(SCAN); } catch { return null; } };
  try {
    out = await runE3Checks({
      endpoints: { identity: "https://identitytoolkit.googleapis.com", securetoken: "https://securetoken.googleapis.com", apiKey }, manifest, auth, db, log: l => console.log(l), admin,
      web: WEB, direct: DIRECT, scanUrl: SCAN, invoker,
      markInvokerTouched: () => { writeFileSync(join(journalDir, `${runId}.invoker-touched`), new Date().toISOString()); },
      livecheckScanToken,
    });
  } catch (e) { failedRun = true; console.error(`[run]      aborted: ${(e as Error).message.slice(0, 200)}`); if (process.env.PORTAL_LIVE_DEBUG) console.error(((e as Error).stack ?? "").split(String.fromCharCode(10)).slice(0, 10).join(String.fromCharCode(10))); }
  finally { if (await finish(manifest, "cleanup")) failedRun = true; }
  for (const o of out.observed) console.log(`  observed: ${o}`);
  const passed = out.results.filter(r => r.ok), notTested = out.results.filter(r => r.status === "not-tested"), failed = out.results.filter(r => !r.ok && r.status !== "not-tested");
  console.log(`[result]   ${passed.length} passed, ${failed.length} failed, ${notTested.length} not tested (of ${out.results.length})${failedRun ? "; RUN OR CLEANUP PROBLEM" : ""}`);
  for (const r of notTested) console.log(`  NOT TESTED: ${r.name} :: ${r.detail}`);
  return failed.length || failedRun || notTested.length ? 1 : 0;
}

main().then(code => { stopWatchdog(); markDone(); process.exitCode = code; }, e => {
  stopWatchdog(); markDone();
  if (e instanceof RefusalError) { console.error(`REFUSED [${e.code}]: ${e.message}`); process.exitCode = 2; }
  else { console.error(`ERROR: ${(e as Error).message.slice(0, 300)}`); process.exitCode = 1; }
});
