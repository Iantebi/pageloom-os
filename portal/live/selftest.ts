import { randomBytes } from "node:crypto";

/** Runs the SAME checks and the SAME cleanup against the local emulators (demo-* project). MFA group is skipped there. */
export async function runSelfTest() {
  const { auth, db } = await import("../src/firebase.js");
  const { RunManifest, cleanupRun } = await import("./manifest.js");
  const { runChecks } = await import("./checks.js");
  const authHost = process.env.FIREBASE_AUTH_EMULATOR_HOST!, fsHost = process.env.FIRESTORE_EMULATOR_HOST!;
  const manifest = new RunManifest(randomBytes(5).toString("hex"));
  const results = await runChecks({
    projectId: process.env.GCLOUD_PROJECT!, endpoints: { identity: `http://${authHost}/identitytoolkit.googleapis.com`, securetoken: `http://${authHost}/securetoken.googleapis.com`, apiKey: "fake-key" },
    firestoreRest: `http://${fsHost}/v1`, mfa: false, strictRefresh: false, manifest, auth, db, log: () => undefined,
  });
  const cleanup = await cleanupRun(manifest, auth, db, { requireEmptyDb: false });
  return { results, cleanup, manifest };
}
