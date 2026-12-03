import { getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";

// Prototype guard: refuse to run against anything but an emulator / demo project.
// Phase C is dummy-data-only; a real project id here would be a configuration error.
const projectId = process.env.GCLOUD_PROJECT ?? "";
if (!projectId.startsWith("demo-")) throw new Error("Portal prototype only runs against demo-* projects (emulators)");
if (!process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_AUTH_EMULATOR_HOST) throw new Error("Firestore and Auth emulators are required");

const app = getApps()[0] ?? initializeApp({ projectId });
export const db = getFirestore(app);
export const auth = getAuth(app);
