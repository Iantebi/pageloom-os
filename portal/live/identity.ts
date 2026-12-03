import { LIVE_SA, RefusalError } from "./guard.js";

/**
 * Online identity check: the FIRST and only cloud call made before Firestore/Auth are touched.
 * It mints a token from the explicit credentials file and asks Google who the token belongs to.
 * Anything other than portal-livecheck aborts the run before any data operation.
 */
export async function assertTokenIdentity(credentialsPath: string): Promise<void> {
  const { GoogleAuth } = await import("google-auth-library");
  const auth = new GoogleAuth({ keyFilename: credentialsPath, scopes: ["https://www.googleapis.com/auth/cloud-platform", "https://www.googleapis.com/auth/userinfo.email"] });
  const client = await auth.getClient();
  const token = (await client.getAccessToken()).token;
  if (!token) throw new RefusalError("TOKEN_MISSING", "could not obtain an access token from the credentials file");
  const r = await fetch("https://oauth2.googleapis.com/tokeninfo", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ access_token: token }) }); // POST body: the token never appears in a URL
  const info = (await r.json().catch(() => ({}))) as { email?: string };
  if (info.email !== LIVE_SA) throw new RefusalError("TOKEN_WRONG_IDENTITY", `the token belongs to "${String(info.email ?? "unknown")}", not ${LIVE_SA}`);
}
