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

// ---- E2-LIVE: act as the two storage service accounts, from the single isolated credentials file --------------------
export const API_SA = "portal-api@pageloom-portal-pilot.iam.gserviceaccount.com";
export const SCAN_SA = "portal-scan@pageloom-portal-pilot.iam.gserviceaccount.com";
const SCOPES = ["https://www.googleapis.com/auth/cloud-platform", "https://www.googleapis.com/auth/userinfo.email"];

/** Credentials of portal-livecheck (the explicit isolated file) as a source for impersonating the other two accounts. */
export async function impersonate(credentialsPath: string, target: string) {
  const { GoogleAuth, Impersonated } = await import("google-auth-library");
  const sourceClient = await new GoogleAuth({ keyFilename: credentialsPath, scopes: SCOPES }).getClient();
  return new Impersonated({ sourceClient: sourceClient as never, targetPrincipal: target, delegates: [], targetScopes: SCOPES, lifetime: 3600 });
}

/** Google must confirm WHO the minted token belongs to, before the identity is used for anything. */
export async function assertImpersonatedIdentity(client: { getAccessToken(): Promise<{ token?: string | null }> }, expected: string): Promise<void> {
  const token = (await client.getAccessToken()).token;
  if (!token) throw new RefusalError("TOKEN_MISSING", `could not obtain a token for ${expected}`);
  const r = await fetch("https://oauth2.googleapis.com/tokeninfo", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ access_token: token }) });
  const info = (await r.json().catch(() => ({}))) as { email?: string };
  if (info.email !== expected) throw new RefusalError("TOKEN_WRONG_IDENTITY", `the token belongs to "${String(info.email ?? "unknown")}", not ${expected}`);
}

/** A Cloud Storage client that signs and calls as the impersonated service account (signing goes through IAM signBlob: no key exists). */
export async function storageAs(client: unknown, serviceAccountEmail: string) {
  const { GoogleAuth } = await import("google-auth-library");
  const { Storage } = await import("@google-cloud/storage");
  const auth = new GoogleAuth({ authClient: client as never, scopes: SCOPES });
  // The Storage client asks its auth wrapper WHO signs, to put the email into the signed URL's credential. An impersonated client
  // cannot answer that question (signing itself works: it goes through IAM signBlob), so state it explicitly. This only names the
  // account: it grants nothing, and the token was already verified to belong to exactly this account.
  const storage = new Storage({ projectId: "pageloom-portal-pilot", authClient: auth as never });
  // The Storage package wraps the auth object in its own (separate copy of the) auth library, so state the signer on THAT wrapper.
  (storage as unknown as { authClient: { getCredentials: () => Promise<{ client_email: string }> } }).authClient.getCredentials = async () => ({ client_email: serviceAccountEmail });
  // Signing: the wrapper builds the IAM endpoint from an undefined universe domain, so sign through the impersonated client itself (same IAM signBlob call, correct endpoint).
  (storage as unknown as { authClient: { sign: (d: string) => Promise<string> } }).authClient.sign = async (data: string) => Buffer.from((await (client as { sign(b: Buffer | string): Promise<{ signedBlob: string }> }).sign(data)).signedBlob, "base64").toString("base64");
  // Authentication of every data request: hand the wrapper the impersonated client itself (it supplies the Authorization header; the storage package's older auth library expects a plain object, not a Headers instance).
  (storage as unknown as { authClient: { getClient: () => Promise<unknown> } }).authClient.getClient = async () => ({ getRequestHeaders: async (u?: string) => { const h = await (client as { getRequestHeaders(u?: string): Promise<unknown> }).getRequestHeaders(u); return h instanceof Headers ? Object.fromEntries(h.entries()) : h; } });
  return storage;
}
