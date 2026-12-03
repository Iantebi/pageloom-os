// Scan service entry point (Cloud Run, private). Runs as portal-scan; talks to Storage and to the local clamd only (no Firestore).
import { Storage } from "@google-cloud/storage";
import { API_ACCOUNT, PILOT, buckets, need } from "./server-config.js";
import { googleCallerAuthorizer } from "./caller-auth.js";
import { createClamdScanner } from "./clamav-scanner.js";
import { GcsStore } from "./gcs-store.js";
import { createScanApp } from "./scan-service.js";

if (process.env.PORTAL_LIVE_PILOT !== PILOT) throw new Error(`scan server: PORTAL_LIVE_PILOT must be ${PILOT}`);
const audience = need("PORTAL_SCAN_AUDIENCE"), port = Number(process.env.PORT ?? 8080);
const storage = new Storage({ projectId: PILOT });
const app = createScanApp({
  store: new GcsStore(buckets(), n => storage.bucket(n) as never),
  scanner: createClamdScanner(),
  authorizeCaller: googleCallerAuthorizer({ audience, allowedEmail: API_ACCOUNT }),
});
app.listen(port, () => console.log(`portal scan service listening on ${port}`));
