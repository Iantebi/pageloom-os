process.env.GCLOUD_PROJECT ??= "demo-pageloom-portal";
const { auth, db } = await import("../src/firebase.js");
const { createApp } = await import("../src/app.js");
import type { AddressInfo } from "node:net";
import type { Member, Schema } from "../src/types.js";

export const PROJECT = process.env.GCLOUD_PROJECT!;
const authHost = process.env.FIREBASE_AUTH_EMULATOR_HOST!;

export const schema: Schema = {
  headline: { type: "text", maxLength: 60, required: true, clientEditable: true },
  cta: { type: "link", maxLength: 200, clientEditable: true },
  hero: { type: "image", maxLength: 0, clientEditable: true },
  seoTitle: { type: "text", maxLength: 70, clientEditable: false },
};

export async function resetAll() {
  await fetch(`http://${process.env.FIRESTORE_EMULATOR_HOST}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: "DELETE" });
  await fetch(`http://${authHost}/emulator/v1/projects/${PROJECT}/accounts`, { method: "DELETE" });
}

export async function seedTenant(tenantId: string, extra: Record<string, unknown> = {}) {
  await db.doc(`tenants/${tenantId}`).set({ name: `Dummy ${tenantId}`, status: "active", ...extra });
  await db.doc(`tenants/${tenantId}/sites/main`).set({ schema });
}

/** Creates an Auth-emulator user + membership (dummy data only) and returns a real ID token. */
export async function makeUser(name: string, member: Member | null) {
  const user = await auth.createUser({ email: `${name}@example.test`, password: "Dummy-pass-123!", emailVerified: true });
  if (member) await db.doc(`members/${user.uid}`).set(member);
  return { uid: user.uid, token: await signIn(`${name}@example.test`) };
}

export async function signIn(email: string): Promise<string> {
  const r = await fetch(`http://${authHost}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password: "Dummy-pass-123!", returnSecureToken: true }) });
  return ((await r.json()) as { idToken: string }).idToken;
}

export async function startServer(deps: Parameters<typeof createApp>[0] = {}) {
  deps = { mfaMode: "off", ...deps }; // existing suites exercise authz/tenancy; MFA policy has its own suite
  const server = createApp(deps).listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call = async (token: string | null, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const r = await fetch(base + path, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { "content-type": "application/json" } : {}), ...headers }, body: body !== undefined ? JSON.stringify(body) : undefined });
    return { status: r.status, body: (await r.json().catch(() => null)) as any };
  };
  const raw = async (token: string, method: string, path: string, body: Buffer | null) => {
    const r = await fetch(base + path, { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/octet-stream" }, body: body ? new Uint8Array(body) : undefined });
    const ct = r.headers.get("content-type");
    return { status: r.status, contentType: ct, headers: r.headers, bytes: Buffer.from(await r.arrayBuffer()) };
  };
  return { base, call, raw, close: () => new Promise<void>(res => { server.close(() => res()); }) };
}
export { auth, db };

/** A review session the way the browser gets one: the signed-in client mints a one-time code, which is then exchanged (from the site's origin). */
export async function reviewSession(api: { url?: string; call: (token: string, method: string, path: string, body?: unknown, headers?: any) => Promise<any> }, userToken: string, base: string, origin: string): Promise<{ code: string; token: string }> {
  const minted = await api.call(userToken, "POST", `${base}/review-session`, { origin });
  const code = minted.body?.data?.code as string;
  const x = await api.call(null as never, "POST", `${base}/review-exchange`, { code }, { origin });
  return { code, token: x.body?.data?.token as string };
}
