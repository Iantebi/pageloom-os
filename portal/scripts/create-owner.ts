// Staff tool: create the portal OWNER (the one account that can reach every client). Local/emulator, pilot or prod only (src/firebase.ts refuses the rest).
// It sends NO e-mail and creates NO password: it prints a one-time "choose your password" link to THIS terminal only. Do not paste the link anywhere.
// usage (prod): $env:PORTAL_LIVE_PROJECT="pageloom-portal-prod"; $env:GCLOUD_PROJECT="pageloom-portal-prod"; $env:GOOGLE_CLOUD_QUOTA_PROJECT="pageloom-portal-prod"
//               node node_modules/tsx/dist/cli.mjs scripts/create-owner.ts --email <owner e-mail> --continue-url https://pageloom-portal-prod.web.app/
import { parseArgs } from "node:util";

let v: ReturnType<typeof parseArgs>["values"] & Record<string, string | undefined>;
try { v = parseArgs({ options: { email: { type: "string" }, "continue-url": { type: "string" } } }).values as typeof v; } catch (e) { console.error((e as Error).message); process.exit(1); }
if (!v.email || !v["continue-url"]) { console.error("usage: --email <owner e-mail> --continue-url <portal url>"); process.exit(1); }
const { createOwner } = await import("../src/owner.js");
try {
  const r = await createOwner(v.email, v["continue-url"]);
  console.log(`owner       ${r.uid} (${r.createdUser ? "new sign-in identity" : "existing identity"}, ${r.createdMember ? "membership created" : "membership already existed"})`);
  console.log(`set-password link (one-time, valid ~1 hour, keep it on this machine):\n${r.setPasswordLink}`);
  console.log("next: open the link in YOUR browser, choose a password, sign in at the portal, and enrol the authenticator (second factor) when asked.");
} catch (e) { console.error(`ERROR: ${(e as Error).message}`); process.exit(1); }
