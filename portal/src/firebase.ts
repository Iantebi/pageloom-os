import { getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";

// Prototype guard: refuse to run against anything but an emulator / demo project.
// Phase C is dummy-data-only; a real project id here would be a configuration error.
const projectId = process.env.GCLOUD_PROJECT ?? "";
// Two modes only. (1) demo-* project + both emulators (default, all tests). (2) E1-LIVE: EXACTLY the pilot project,
// explicit switch, NO emulator variables, credentials come from the explicit file set by live/run.ts after live/guard.ts passed.
const LIVE_PILOT = "pageloom-portal-pilot";
if (process.env.PORTAL_LIVE_PILOT === LIVE_PILOT) {
  if (projectId !== LIVE_PILOT) throw new Error("Live mode requires GCLOUD_PROJECT to be exactly the pilot project");
  if (process.env.FIRESTORE_EMULATOR_HOST || process.env.FIREBASE_AUTH_EMULATOR_HOST) throw new Error("Live mode must not run with emulator variables set");
} else {
  if (!projectId.startsWith("demo-")) throw new Error("Portal prototype only runs against demo-* projects (emulators)");
  if (!process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_AUTH_EMULATOR_HOST) throw new Error("Firestore and Auth emulators are required");
}

const app = getApps()[0] ?? initializeApp({ projectId });
export const db = getFirestore(app);
export const auth = getAuth(app);
