import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Auth } from "firebase-admin/auth";
import type { Firestore } from "firebase-admin/firestore";
import type { RunManifest } from "./manifest.js";
import { type Endpoints, mfaEnrollFinalize, mfaEnrollStart, mfaSignInFinalize, refreshToken, signInPassword } from "./rest.js";
import { base32Decode, totp } from "./totp.js";

export interface Ctx {
  projectId: string; endpoints: Endpoints; firestoreRest: string;
  /** true = real Identity Platform with TOTP (live). false = emulator self-test: staff run without MFA, MFA group skipped. */
  mfa: boolean;
  /** assert that a revoked refresh token is rejected by the token endpoint (live only; the emulator does not model it) */
  strictRefresh: boolean;
  manifest: RunManifest; auth: Auth; db: Firestore; log: (line: string) => void;
}
export interface Result { name: string; ok: boolean; detail?: string }

const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));
const password = () => `Aa1-${randomBytes(18).toString("base64url")}`; // meets the 12-char / upper / lower / digit policy; never printed or stored
const claims = (jwt: string) => JSON.parse(Buffer.from(jwt.split(".")[1]!, "base64url").toString("utf8")) as { firebase?: { sign_in_second_factor?: string } };
const ok = (cond: unknown, msg: string) => { if (!cond) throw new Error(msg); };

const SCHEMA = {
  headline: { type: "text", maxLength: 60, required: true, clientEditable: true },
  seoTitle: { type: "text", maxLength: 70, clientEditable: false },
};

export async function runChecks(ctx: Ctx): Promise<Result[]> {
  const { createApp } = await import("../src/app.js");
  const { MemoryStore, testMarkerScanner } = await import("../src/storage.js");
  const { manifest: m, auth, db, endpoints: ep } = ctx;
  const results: Result[] = [];
  const rec = async (name: string, fn: () => Promise<void>) => {
    const t0 = Date.now();
    try { await fn(); results.push({ name, ok: true }); ctx.log(`  PASS  (${Date.now() - t0} ms)  ${name}`); }
    catch (e) { const detail = (e as Error).message.slice(0, 220); results.push({ name, ok: false, detail }); ctx.log(`  FAIL  (${Date.now() - t0} ms)  ${name} :: ${detail}`); }
  };

  // ---- seed: users, tenants, memberships. Everything is registered in the manifest BEFORE it is written.
  const pw: Record<string, string> = {}, uid: Record<string, string> = {};
  for (const tag of ["owner", "admin", "ca", "cb", "cc"]) {
    const email = m.emailFor(tag); pw[tag] = password(); m.expectEmail(email);
    const u = await auth.createUser({ email, password: pw[tag], emailVerified: true });
    m.trackUser(u.uid, email); uid[tag] = u.uid;
  }
  const T = { a: m.tenantFor("a"), b: m.tenantFor("b"), c: m.tenantFor("c") };
  for (const id of Object.values(T)) {
    m.trackTenant(id);
    await db.doc(`tenants/${id}`).set({ name: `Livecheck ${id}`, status: "active" });
    await db.doc(`tenants/${id}/sites/main`).set({ schema: SCHEMA });
  }
  await db.doc(`members/${uid.owner}`).set({ role: "owner", tenantIds: [] });
  await db.doc(`members/${uid.admin}`).set({ role: "admin", tenantIds: [T.a, T.b] });
  await db.doc(`members/${uid.ca}`).set({ role: "client", tenantIds: [T.a] });
  await db.doc(`members/${uid.cb}`).set({ role: "client", tenantIds: [T.b] });
  await db.doc(`members/${uid.cc}`).set({ role: "client", tenantIds: [T.c] });

  const store = new MemoryStore();
  const server = createApp({ store, scanner: testMarkerScanner, mfaMode: ctx.mfa ? "staff" : "off" }).listen(0, "127.0.0.1");
  await new Promise<void>(res => server.once("listening", () => res()));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call = async (token: string | null, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const r = await fetch(base + path, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { "content-type": "application/json" } : {}), ...headers }, body: body !== undefined ? JSON.stringify(body) : undefined });
    const text = await r.text(); let json: any = null; try { json = JSON.parse(text); } catch { /* not json */ }
    return { status: r.status, json, text };
  };
  const S = (t: string) => `/api/tenants/${t}/sites/main`;
  const login = async (tag: string) => { const r = await signInPassword(ep, m.emailFor(tag), pw[tag]!); ok(r.idToken, `${tag}: password sign-in returned no token (${r.code ?? r.status})`); return r; };

  try {
    // ================= A. sign-in of the three clients
    const tok: Record<string, string> = {}, refresh: Record<string, string> = {};
    await rec("clients can sign in and the API accepts their token", async () => {
      for (const tag of ["ca", "cb", "cc"]) { const r = await login(tag); tok[tag] = r.idToken!; refresh[tag] = r.refreshToken ?? ""; ok((await call(tok[tag]!, "GET", `${S(T[tag === "ca" ? "a" : tag === "cb" ? "b" : "c"])}/content`)).status === 200, `${tag}: own content not readable`); }
    });

    // ================= B. MFA for staff (real TOTP; live only)
    tok.owner = ""; tok.admin = "";
    if (ctx.mfa) {
      const enrolled: Record<string, { secret: string; digits: number; periodSec: number; algo: string }> = {};
      await rec("staff WITHOUT a second factor are refused (403 MFA_REQUIRED, /api/me mfaRequired)", async () => {
        for (const tag of ["owner", "admin"]) {
          const r = await login(tag);
          const x = await call(r.idToken!, "GET", `${S(T.a)}/content`);
          ok(x.status === 403 && x.json?.error?.code === "MFA_REQUIRED", `${tag}: expected 403 MFA_REQUIRED, got ${x.status}`);
          const me = await call(r.idToken!, "GET", "/api/me"); ok(me.json?.data?.mfaRequired === true, `${tag}: mfaRequired not reported`);
          const s = await mfaEnrollStart(ep, r.idToken!); ok(s.status === 200 && s.secret && s.sessionInfo, `${tag}: TOTP enrollment start failed (${s.code ?? s.status})`);
          const code = totp(base32Decode(s.secret!), Date.now(), { digits: s.digits, periodSec: s.periodSec, algo: s.algo });
          const f = await mfaEnrollFinalize(ep, r.idToken!, s.sessionInfo!, code); ok(f.status === 200, `${tag}: TOTP enrollment finalize failed (${f.code ?? f.status})`);
          enrolled[tag] = { secret: s.secret!, digits: s.digits, periodSec: s.periodSec, algo: s.algo };
        }
      });
      // The enrollment code is spent for its window. The project accepts adjacent windows (adjacentIntervals=1), so sign in with the NEXT
      // window's code immediately; only if that is rejected do we wait for the next window (no long idle period by default).
      const period = enrolled.owner?.periodSec ?? 30;
      await rec("after enrollment a password alone yields NO token; wrong code rejected; right code gives a token carrying the second factor", async () => {
        for (const tag of ["owner", "admin"]) {
          const e = enrolled[tag]; ok(e, `${tag}: not enrolled`);
          const p = await signInPassword(ep, m.emailFor(tag), pw[tag]!);
          ok(!p.idToken && p.mfaPendingCredential && p.mfaEnrollmentId, `${tag}: password-only sign-in must not return a token`);
          const codeAt = (offsetMs: number) => totp(base32Decode(e!.secret), Date.now() + offsetMs, { digits: e!.digits, periodSec: e!.periodSec, algo: e!.algo });
          const next = codeAt(period * 1000), badCode = next === "000000" || codeAt(0) === "000000" ? "000001" : "000000";
          const bad = await mfaSignInFinalize(ep, p.mfaPendingCredential!, p.mfaEnrollmentId!, badCode); ok(bad.status !== 200 && !bad.idToken, `${tag}: a wrong code was accepted`);
          let g = await mfaSignInFinalize(ep, p.mfaPendingCredential!, p.mfaEnrollmentId!, next);
          if (g.status !== 200) { // fallback: wait for the next window and use the current code with a fresh pending credential
            await sleep(period * 1000 - (Date.now() % (period * 1000)) + 1500);
            const p2 = await signInPassword(ep, m.emailFor(tag), pw[tag]!); ok(p2.mfaPendingCredential && p2.mfaEnrollmentId, `${tag}: second password sign-in returned no pending credential`);
            g = await mfaSignInFinalize(ep, p2.mfaPendingCredential!, p2.mfaEnrollmentId!, codeAt(0));
          }
          ok(g.status === 200 && g.idToken, `${tag}: right code rejected (${g.code ?? g.status})`);
          ok(claims(g.idToken!).firebase?.sign_in_second_factor === "totp", `${tag}: token lacks sign_in_second_factor=totp`);
          tok[tag] = g.idToken!;
        }
      });
      await rec("with the second factor staff are accepted; clients never needed one", async () => {
        ok((await call(tok.admin!, "GET", `${S(T.a)}/content`)).status === 200, "admin with TOTP refused");
        ok((await call(tok.owner!, "GET", `${S(T.a)}/content`)).status === 200, "owner with TOTP refused");
        ok((await call(tok.ca!, "GET", `${S(T.a)}/content`)).status === 200, "client refused");
      });
    } else {
      for (const tag of ["owner", "admin"]) tok[tag] = (await login(tag)).idToken!;
    }

    // ================= C. customer separation
    const SECRET = `B-SECRET-${m.runId}`;
    await rec("tenant B publishes real content (marker string present only there)", async () => {
      ok((await call(tok.cb!, "PUT", `${S(T.b)}/draft`, { expectedVersion: 0, values: { headline: SECRET } })).status === 200, "B draft failed");
      ok((await call(tok.cb!, "POST", `${S(T.b)}/publish`)).status === 201, "B publish failed");
    });
    await rec("client A cannot read/write/publish/restore/freeze/audit tenant B (and never sees the marker)", async () => {
      const attempts: [string, string, unknown?][] = [["GET", `${S(T.b)}/content`], ["GET", `${S(T.b)}/versions`], ["PUT", `${S(T.b)}/draft`, { expectedVersion: 1, values: { headline: "HACKED" } }], ["POST", `${S(T.b)}/publish`], ["POST", `${S(T.b)}/restore/1`], ["POST", `/api/tenants/${T.b}/freeze`, { disabled: true }], ["GET", `/api/tenants/${T.b}/audit`], ["POST", `${S(T.b)}/assets`, { size: 100 }], ["GET", `${S(T.b)}/assets/00000000-0000-4000-8000-000000000000/file`]];
      for (const [method, path, body] of attempts) { const r = await call(tok.ca!, method, path, body); ok([403, 404].includes(r.status), `${method} ${path} -> ${r.status}`); ok(!r.text.includes(SECRET), `${method} ${path} leaked the marker`); }
      const intact = await call(tok.cb!, "GET", `${S(T.b)}/content`); ok(intact.json?.data?.published?.values?.headline === SECRET && intact.json.data.published.version === 1, "tenant B data changed");
    });
    await rec("tenant id smuggled in body/header/query is ignored; foreign and non-existent tenants look identical", async () => {
      const r = await call(tok.ca!, "PUT", `${S(T.a)}/draft`, { expectedVersion: 0, tenantId: T.b, values: { headline: "x" } }, { "x-tenant-id": T.b }); ok(r.status === 400, `extra key accepted (${r.status})`);
      const q = await call(tok.ca!, "GET", `${S(T.a)}/content?tenantId=${T.b}`, undefined, { "x-tenant-id": T.b }); ok(q.status === 200 && !q.text.includes(SECRET), "query/header smuggling changed the result");
      const foreign = await call(tok.ca!, "GET", `${S(T.b)}/content`), ghost = await call(tok.ca!, "GET", `${S(`${m.prefix}-ghost`)}/content`);
      ok(foreign.status === ghost.status && JSON.stringify(foreign.json) === JSON.stringify(ghost.json), "foreign vs non-existent tenant distinguishable");
    });
    await rec("/api/me and staff scope: each role sees exactly its own tenants", async () => {
      const ids = (r: { json: any }) => (r.json?.data?.tenants ?? []).map((t: { id: string }) => t.id).sort();
      ok(JSON.stringify(ids(await call(tok.ca!, "GET", "/api/me"))) === JSON.stringify([T.a]), "client A sees more than its tenant");
      ok(JSON.stringify(ids(await call(tok.cc!, "GET", "/api/me"))) === JSON.stringify([T.c]), "client C sees more than its tenant");
      const admin = ids(await call(tok.admin!, "GET", "/api/me")); ok(admin.includes(T.a) && admin.includes(T.b) && !admin.includes(T.c), "admin scope wrong");
      ok((await call(tok.admin!, "GET", `${S(T.c)}/content`)).status === 404, "admin reached an unassigned tenant");
      for (const t of Object.values(T)) ok((await call(tok.owner!, "GET", `${S(t)}/content`)).status === 200, "owner cannot reach a tenant");
    });
    await rec("direct Firestore access with each client's real token is denied by the deployed rules", async () => {
      for (const tag of ["ca", "cb", "cc"]) for (const path of [`members/${uid[tag]}`, `tenants/${T.b}`, `tenants/${T.b}/sites/main/content/current`, "auditLog"]) {
        const r = await fetch(`${ctx.firestoreRest}/projects/${ctx.projectId}/databases/(default)/documents/${path}`, { headers: { authorization: `Bearer ${tok[tag]}` } });
        ok(r.status === 403, `${tag} -> ${path} returned ${r.status}`);
      }
    });

    // ================= D. session revocation: a token issued BEFORE revocation must be rejected afterwards
    await rec("a token issued before 'revoke sessions' is rejected by the server afterwards (client)", async () => {
      const r = await login("cc"); const t1 = r.idToken!;
      ok((await call(t1, "GET", `${S(T.c)}/content`)).status === 200, "T1 not accepted before revocation");
      await sleep(2200); await auth.revokeRefreshTokens(uid.cc!); await sleep(1500); // 1-second resolution: revoke in a later second than issuance
      ok((await call(t1, "GET", `${S(T.c)}/content`)).status === 401, "T1 (issued before revocation, still unexpired) was STILL accepted");
      if (ctx.strictRefresh) { const x = await refreshToken(ep, r.refreshToken!); ok(x.status >= 400, `a revoked refresh token was exchanged (${x.status})`); }
      const fresh = await login("cc"); ok((await call(fresh.idToken!, "GET", `${S(T.c)}/content`)).status === 200, "a new sign-in after revocation does not work");
      ok((await call(t1, "GET", `${S(T.c)}/content`)).status === 401, "T1 became valid again");
    });
    await rec("a second-factor staff token is also rejected after its sessions are revoked", async () => {
      ok((await call(tok.admin!, "GET", `${S(T.a)}/content`)).status === 200, "admin token not accepted before revocation");
      await sleep(2200); await auth.revokeRefreshTokens(uid.admin!); await sleep(1500);
      ok((await call(tok.admin!, "GET", `${S(T.a)}/content`)).status === 401, "admin token issued before revocation was STILL accepted");
    });
    await rec("a disabled account's existing token is rejected", async () => {
      ok((await call(tok.ca!, "GET", `${S(T.a)}/content`)).status === 200, "client A token not accepted before disabling");
      await auth.updateUser(uid.ca!, { disabled: true }); await sleep(1500);
      ok((await call(tok.ca!, "GET", `${S(T.a)}/content`)).status === 401, "a disabled account's token was STILL accepted");
    });
  } finally {
    await new Promise<void>(res => server.close(() => res()));
  }
  return results;
}
