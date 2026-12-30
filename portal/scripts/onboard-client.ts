// Staff tool: open a client (tenant + public site) from a template and print the invitation link. Local/emulator, pilot or prod only (allow-list in src/firebase.ts; prod needs PORTAL_LIVE_PROJECT + GCLOUD_PROJECT + GOOGLE_CLOUD_QUOTA_PROJECT and a staff login):
// src/firebase.ts refuses any other project. It sends NO e-mail and never prints a password.
// usage (from portal/, with the emulators running): node node_modules/tsx/dist/cli.mjs scripts/onboard-client.ts --name "..." --email x@example.test --template landing-basic --base-url http://127.0.0.1:8787 [--site-url http://127.0.0.1:8788/template] [--key <idempotency key>]
import { parseArgs } from "node:util";

let v: ReturnType<typeof parseArgs>["values"] & Record<string, string | undefined>;
try { v = parseArgs({ options: { name: { type: "string" }, email: { type: "string" }, template: { type: "string", default: "landing-basic" }, "base-url": { type: "string" }, "site-url": { type: "string" }, key: { type: "string" }, "source-app": { type: "string" } }, strict: true }).values as typeof v; } catch (e) { console.error("ERROR: " + (e as Error).message); process.exit(2); }
if (!v.name || !v.email || !v["base-url"]) { console.error('usage: --name "<client name>" --email <invitee> --base-url <portal url> [--template landing-basic] [--site-url <site url>] [--key <idempotency key>] [--source-app <app id, required for a private template from PRIVATE_TEMPLATES_DIR>]'); process.exit(2); }
const { onboardClient } = await import("../src/onboard.js");
try {
  const r = await onboardClient({ name: v.name, email: v.email, template: v.template!, baseUrl: v["base-url"], siteUrl: v["site-url"], idempotencyKey: v.key, sourceAppId: v["source-app"] });
  console.log(`client      ${r.tenantId} ${r.reusedTenant ? "(existing, reused)" : "(new; isolation self-check " + r.checks + " combinations)"}`);
  console.log(`public id   ${r.publicId}`);
  if (r.siteLink) console.log(`site        ${r.siteLink}`);
  console.log(`invite link ${r.inviteLink}`);
  console.log(`expires     ${r.inviteExpiresAt}`);
  console.log(`note        ${r.note}`);
} catch (e) { console.error(`ERROR: ${(e as Error).message}`); process.exit(1); }
