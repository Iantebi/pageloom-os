// API entry point for Cloud Run (pilot). Refuses to start unless it is configured for EXACTLY the pilot project.
// Identity: the service's own runtime service account (portal-api) through ADC. No key file, no secret in the environment.
import { PILOT, need, buckets, BACKUP_BUCKET } from "./server-config.js";
import { createApp } from "./app.js";
import { GcsStore } from "./gcs-store.js";
import { createRemoteProcessor } from "./remote-processor.js";
import { createUploadSlots } from "./upload-url.js";

if (process.env.PORTAL_LIVE_PILOT !== PILOT || process.env.GCLOUD_PROJECT !== PILOT) throw new Error(`server: PORTAL_LIVE_PILOT and GCLOUD_PROJECT must both be ${PILOT}`);
const scanUrl = need("PORTAL_SCAN_URL"), apiKey = need("PORTAL_WEB_API_KEY"), port = Number(process.env.PORT ?? 8080);

const { getStorage } = await import("firebase-admin/storage");
const { GoogleAuth } = await import("google-auth-library");
const idTokens = new GoogleAuth();
const b = buckets();
const app = createApp({
  store: new GcsStore({ ...b, backup: BACKUP_BUCKET }), // the scan service never gets the backup zone
  uploads: createUploadSlots({ bucket: getStorage().bucket(b.quarantine) as never }),
  processor: createRemoteProcessor({
    url: scanUrl,
    getIdToken: async () => (await idTokens.getIdTokenClient(new URL(scanUrl).origin)).idTokenProvider.fetchIdToken(new URL(scanUrl).origin),
  }),
  mfaMode: "staff", devLogin: false,
  webAuth: { apiKey, authDomain: `${PILOT}.firebaseapp.com`, projectId: PILOT },
});
app.set("trust proxy", Number(process.env.PORTAL_TRUST_PROXY ?? 0)); // hops of proxies in front (Hosting/Cloud Run): decided at deploy time, default none
app.listen(port, () => console.log(`portal api listening on ${port}`));
