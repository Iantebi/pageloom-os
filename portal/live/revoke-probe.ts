// Diagnostic (prod/pilot allow-list): does a revoked session stop working, and where? One dummy user, always deleted.
import { randomBytes } from "node:crypto";
import { assertLiveGuard, defaultAdcPaths, parseArgs } from "./guard.js";
import { TARGET } from "./target.js";
import { signInPassword } from "./rest.js";

const args = parseArgs(process.argv.slice(2));
const { credentialsPath, apiKey } = assertLiveGuard({ env: process.env, credentialsPath: args.credentials, apiKey: process.env.PORTAL_LIVE_API_KEY, defaultAdcPaths: defaultAdcPaths() });
process.env.GOOGLE_APPLICATION_CREDENTIALS = credentialsPath; process.env.GCLOUD_PROJECT = TARGET.project; delete process.env.GOOGLE_CLOUD_QUOTA_PROJECT;
const { assertTokenIdentity } = await import("./identity.js"); await assertTokenIdentity(credentialsPath);
const { auth, db } = await import("../src/firebase.js");
const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));
const email = `livecheck-probe-${randomBytes(4).toString("hex")}@example.test`, pw = `Aa1-${randomBytes(18).toString("base64url")}`;
const ep = { identity: "https://identitytoolkit.googleapis.com", securetoken: "https://securetoken.googleapis.com", apiKey };
const me = async (t: string, base: string) => (await fetch(`${base}/api/me`, { headers: { authorization: `Bearer ${t}` } })).status;
let uid = "";
try {
  uid = (await auth.createUser({ email, password: pw, emailVerified: true })).uid;
  await db.doc(`members/${uid}`).set({ role: "client", tenantIds: [] });
  const s = await signInPassword(ep, email, pw); const t = String(s.idToken);
  const p = JSON.parse(Buffer.from(t.split(".")[1]!, "base64url").toString()) as { iat: number; auth_time: number };
  console.log(`before revoke: front door ${await me(t, TARGET.web)}, direct ${await me(t, TARGET.direct)}; iat-auth_time=${p.iat - p.auth_time}s`);
  const v0 = (await auth.getUser(uid)).tokensValidAfterTime; await sleep(2200); const tr = Math.floor(Date.now() / 1000); await auth.revokeRefreshTokens(uid);
  console.log(`validSince before: ${Math.round(Date.parse(v0!) / 1000 - p.auth_time)}s vs auth_time; revoke call at auth_time+${tr - p.auth_time}s`);
  const u = await auth.getUser(uid); console.log(`validSince set: ${Boolean(u.tokensValidAfterTime)}; relative to auth_time: ${Math.round(Date.parse(u.tokensValidAfterTime!) / 1000 - p.auth_time)}s`);
  try { await auth.verifyIdToken(t, true); console.log("local verifyIdToken(checkRevoked): ACCEPTED"); } catch (e) { console.log(`local verifyIdToken(checkRevoked): rejected (${(e as { code?: string }).code})`); }
  for (const w of [0, 3, 10, 20]) { await sleep(w * 1000); console.log(`+${w}s: front door ${await me(t, TARGET.web)}, direct ${await me(t, TARGET.direct)}`); }
} finally {
  if (uid) { await db.doc(`members/${uid}`).delete().catch(() => {}); await auth.deleteUser(uid).catch(() => {}); console.log("probe user deleted"); }
}
