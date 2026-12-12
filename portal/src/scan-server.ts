// Scan service entry point (Cloud Run, private). Runs as portal-scan; talks to Storage and to the local clamd only (no Firestore).
import { Storage } from "@google-cloud/storage";
import { liveProject, projectConfig, need } from "./server-config.js";
import { googleCallerAuthorizer } from "./caller-auth.js";
import { createClamdScanner } from "./clamav-scanner.js";
import { GcsStore } from "./gcs-store.js";
import { createScanApp } from "./scan-service.js";

const cfg = projectConfig(liveProject());
const audience = need("PORTAL_SCAN_AUDIENCE"), port = Number(process.env.PORT ?? 8080);
const storage = new Storage({ projectId: cfg.project });
const app = createScanApp({
  store: new GcsStore(cfg.buckets, n => storage.bucket(n) as never),
  scanner: createClamdScanner(),
  authorizeCaller: googleCallerAuthorizer({ audience, allowedEmail: cfg.apiAccount }),
});
app.listen(port, () => console.log(`portal scan service listening on ${port}`));
