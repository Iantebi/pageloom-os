// API entry point for Cloud Run (pilot). Refuses to start unless it is configured for EXACTLY the pilot project.
// Identity: the service's own runtime service account (portal-api) through ADC. No key file, no secret in the environment.
import { liveProject, projectConfig, need, BACKUP_BUCKET } from "./server-config.js";
import { createApp } from "./app.js";
import { GcsStore } from "./gcs-store.js";
import { createRemoteProcessor } from "./remote-processor.js";
import { googleCallerAuthorizer } from "./caller-auth.js";
import { createUploadSlots } from "./upload-url.js";
import { setFeedbackNotifier } from "./feedback.js";
import { createMailer } from "./mailer.js";
import { buildAccountEmail } from "./email-templates.js";

const cfg = projectConfig(liveProject()); // refuses to start unless configured for exactly one allowed project
const scanUrl = need("PORTAL_SCAN_URL"), apiKey = need("PORTAL_WEB_API_KEY"), port = Number(process.env.PORT ?? 8080);

const { getStorage } = await import("firebase-admin/storage");
const { GoogleAuth } = await import("google-auth-library");
const idTokens = new GoogleAuth();
const b = cfg.buckets;
const app = createApp({
  store: new GcsStore({ ...b, backup: BACKUP_BUCKET }, undefined, cfg.backupPrefix ? { backup: cfg.backupPrefix } : {}), // the scan service never gets the backup zone
  uploads: createUploadSlots({ bucket: getStorage().bucket(b.quarantine) as never }),
  processor: createRemoteProcessor({
    url: scanUrl,
    getIdToken: async () => (await idTokens.getIdTokenClient(new URL(scanUrl).origin)).idTokenProvider.fetchIdToken(new URL(scanUrl).origin),
  }),
  mfaMode: "staff", devLogin: false,
  backupCaller: googleCallerAuthorizer({ audience: need("PORTAL_API_AUDIENCE"), allowedEmail: `portal-scheduler@${cfg.project}.iam.gserviceaccount.com` }),
  webAuth: { apiKey, authDomain: cfg.authDomain, projectId: cfg.project },
});
app.set("trust proxy", Number(process.env.PORTAL_TRUST_PROXY ?? 0)); // hops of proxies in front (Hosting/Cloud Run): decided at deploy time, default none
// Owner e-mail when a client sends a round. Off unless all of these are set; the log line (and its alert) stays either way.
const { MAIL_API_KEY, MAIL_FROM, MAIL_OWNER, PORTAL_PUBLIC_URL } = process.env;
if (MAIL_API_KEY && MAIL_FROM && MAIL_OWNER && PORTAL_PUBLIC_URL) {
  const send = createMailer({ apiKey: MAIL_API_KEY, from: MAIL_FROM });
  setFeedbackNotifier(async e => {
    console.log(JSON.stringify({ severity: "NOTICE", event: "feedback.round_submitted", ...e }));
    await send({ to: MAIL_OWNER, ...buildAccountEmail("roundForOwner", "he", PORTAL_PUBLIC_URL) }, `round-${e.tenantId}-${e.siteId}-${e.round}`);
  });
}
app.listen(port, () => console.log(`portal api listening on ${port}`));
