import { createHash, randomBytes, randomUUID } from "node:crypto";
import { TARGET } from "./target.js";
import { request as httpsRequest } from "node:https";
import sharp from "sharp";
import type { Auth } from "firebase-admin/auth";
import type { Firestore } from "firebase-admin/firestore";
import type { RunManifest } from "./manifest.js";
import { type Endpoints, mfaEnrollFinalize, mfaEnrollStart, mfaSignInFinalize, signInPassword } from "./rest.js";
import { BUCKETS, type BucketOf } from "./storage-cleanup.js";
import { base32Decode, totp } from "./totp.js";

/**
 * E3-C: the deployed system, exercised ONLY through its public front door (https://pageloom-portal-pilot.web.app), like a real customer.
 * Admin access (Firestore/Auth/Storage as portal-livecheck) is used to seed dummy users/tenants, to LOOK at results the API does not
 * expose (bucket contents, rate-limit counters) and to clean up. Nothing here shortcuts the API.
 */
export interface E3Ctx {
  endpoints: Endpoints; manifest: RunManifest; auth: Auth; db: Firestore; log: (l: string) => void; admin: BucketOf;
  web: string; direct: string; scanUrl: string;
  /** Cloud Run IAM of portal-scan: the single temporary change (fail-closed test). */
  invoker: { ensure(on: boolean): Promise<boolean>; present(): Promise<boolean> };
  /** persists the intent BEFORE the change, so an interrupted run can be repaired by --resume-cleanup */
  markInvokerTouched: () => void;
  /** Google ID token (audience = scan service) for portal-livecheck; null if it cannot be minted */
  livecheckScanToken: () => Promise<string | null>;
}
export interface Result { name: string; ok: boolean; detail?: string; status?: "not-tested" }

const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));
const ok = (cond: unknown, msg: string) => { if (!cond) throw new Error(msg); };
class NotTested extends Error {}
const password = () => `Aa1-${randomBytes(18).toString("base64url")}`; // never printed or stored
const SCHEMA = { headline: { type: "text", maxLength: 60, required: true, clientEditable: true }, hero: { type: "image", maxLength: 0, clientEditable: true } };
const ORIGIN = TARGET.web;
const png = (w: number, h: number, c: string) => sharp({ create: { width: w, height: h, channels: 3, background: c } }).png().toBuffer();
const eicar = () => ["X5O!P%@AP[4\\PZX54(P^)7CC)7}$", "EICAR-STANDARD-ANTIVIRUS-TEST-FILE", "!$H+H*"].join(""); // assembled at run time
const claims = (t: string) => JSON.parse(Buffer.from(t.split(".")[1]!, "base64url").toString()) as { firebase?: { sign_in_second_factor?: string } };

async function putTo(url: string, headers: Record<string, string>, body: Buffer) {
  const r = await fetch(url, { method: "PUT", headers, body: new Uint8Array(body) }); await r.arrayBuffer().catch(() => undefined);
  return r.status;
}
function preflight(url: string, origin: string): Promise<{ status: number; allow?: string }> {
  const u = new URL(url);
  return new Promise((resolve, reject) => {
    const req = httpsRequest({ host: u.host, path: u.pathname, method: "OPTIONS", headers: { origin, "access-control-request-method": "PUT", "access-control-request-headers": "content-type,x-goog-content-length-range,x-goog-if-generation-match" } },
      res => { res.resume(); resolve({ status: res.statusCode ?? 0, allow: String(res.headers["access-control-allow-origin"] ?? "") || undefined }); });
    req.on("error", reject); req.end();
  });
}
const limiterDoc = (name: string, key: string) => createHash("sha256").update(`${name}:${key}`).digest("hex").slice(0, 40);

export async function runE3Checks(ctx: E3Ctx): Promise<{ results: Result[]; observed: string[] }> {
  const { manifest: m, auth, db, endpoints: ep } = ctx;
  const Q = BUCKETS.quarantine, C = BUCKETS.clean;
  const results: Result[] = [], observed: string[] = [];
  const rec = async (name: string, fn: () => Promise<void>) => {
    const t0 = Date.now();
    try { await fn(); results.push({ name, ok: true }); ctx.log(`  PASS  (${Date.now() - t0} ms)  ${name}`); }
    catch (e) {
      if (e instanceof NotTested) { results.push({ name, ok: false, status: "not-tested", detail: e.message }); ctx.log(`  NOT TESTED  ${name} :: ${e.message}`); }
      else { const detail = (e as Error).message.slice(0, 260); results.push({ name, ok: false, detail }); ctx.log(`  FAIL  (${Date.now() - t0} ms)  ${name} :: ${detail}`); }
    }
  };

  // ---- seed (journaled BEFORE it is written): two tenants; client A, client B, an admin on both, an owner
  const T = { a: m.tenantFor("a"), b: m.tenantFor("b") }, pw: Record<string, string> = {}, uid: Record<string, string> = {};
  for (const id of Object.values(T)) { m.trackTenant(id); await db.doc(`tenants/${id}`).set({ name: `Livecheck ${id}`, status: "active" }); await db.doc(`tenants/${id}/sites/main`).set({ schema: SCHEMA }); }
  const members = { ca: { role: "client", tenantIds: [T.a] }, cb: { role: "client", tenantIds: [T.b] }, admin: { role: "admin", tenantIds: [T.a, T.b] }, owner: { role: "owner", tenantIds: [] } } as const;
  for (const [tag, member] of Object.entries(members)) {
    const email = m.emailFor(tag); pw[tag] = password(); m.expectEmail(email);
    const u = await auth.createUser({ email, password: pw[tag], emailVerified: true }); m.trackUser(u.uid, email); uid[tag] = u.uid;
    await db.doc(`members/${u.uid}`).set(member);
  }
  const login = async (tag: string) => { const r = await signInPassword(ep, m.emailFor(tag), pw[tag]!); ok(r.idToken, `${tag}: sign-in failed (${r.code ?? r.status})`); return r; };
  const call = async (token: string | null, method: string, path: string, body?: unknown, base = ctx.web, extra: Record<string, string> = {}) => {
    const r = await fetch(base + path, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { "content-type": "application/json" } : {}), ...extra }, body: body !== undefined ? JSON.stringify(body) : undefined });
    const buf = Buffer.from(await r.arrayBuffer()); let json: any = null; try { json = JSON.parse(buf.toString()); } catch { /* binary */ }
    return { status: r.status, json, buf, type: r.headers.get("content-type") ?? "" };
  };
  const S = (t: string) => `/api/tenants/${t}/sites/main`;
  const tok: Record<string, string> = {};
  const sizeOf = async (bucket: string, key: string) => { try { const [md] = await ctx.admin(bucket).file(key).getMetadata(); return Number(md.size); } catch (e) { if ((e as { code?: number }).code === 404) return null; throw e; } };

  // upload a file the way the SPA does: init -> signed PUT straight to the bucket -> finalize
  const upload = async (token: string, tenant: string, bytes: Buffer, declared = bytes.length) => {
    const init = await call(token, "POST", `${S(tenant)}/assets`, { size: declared }); ok(init.status === 201, `init -> ${init.status} ${init.json?.error?.code ?? ""}`);
    const { assetId, upload: slot } = init.json.data as { assetId: string; upload: { url: string; headers: Record<string, string> } };
    const put = await putTo(slot.url, slot.headers, bytes); ok(put === 200, `signed PUT -> ${put}`);
    return { assetId, slot, finalize: async () => { const t0 = Date.now(); const r = await call(token, "POST", `${S(tenant)}/assets/${assetId}/finalize`); return { ...r, ms: Date.now() - t0 }; } };
  };
  let firstClean: { assetId: string; ms: number } | undefined;

  // ================= A. sign-in and second factor, through the public front door
  await rec("A1 a client signs in and /api/me shows ONLY their own tenant", async () => {
    tok.ca = (await login("ca")).idToken!; tok.cb = (await login("cb")).idToken!;
    const me = await call(tok.ca, "GET", "/api/me"); ok(me.status === 200, `/api/me -> ${me.status}`);
    const ids = JSON.stringify(me.json?.data ?? {}); ok(ids.includes(T.a) && !ids.includes(T.b), "tenant list is wrong");
  });
  const enrolled: Record<string, { secret: string; digits: number; periodSec: number; algo: string }> = {};
  await rec("A2 staff WITHOUT a second factor are refused (403 MFA_REQUIRED); TOTP enrollment works", async () => {
    for (const tag of ["owner", "admin"]) {
      const r = await login(tag), x = await call(r.idToken!, "GET", `${S(T.a)}/content`);
      ok(x.status === 403 && x.json?.error?.code === "MFA_REQUIRED", `${tag}: expected 403 MFA_REQUIRED, got ${x.status}`);
      const s = await mfaEnrollStart(ep, r.idToken!); ok(s.status === 200 && s.secret && s.sessionInfo, `${tag}: enroll start ${s.code ?? s.status}`);
      const code = totp(base32Decode(s.secret!), Date.now(), { digits: s.digits, periodSec: s.periodSec, algo: s.algo });
      const f = await mfaEnrollFinalize(ep, r.idToken!, s.sessionInfo!, code); ok(f.status === 200, `${tag}: enroll finalize ${f.code ?? f.status}`);
      enrolled[tag] = { secret: s.secret!, digits: s.digits, periodSec: s.periodSec, algo: s.algo };
    }
  });
  await rec("A3 password alone yields NO token; a wrong code is refused; the right code gives a token with the second factor", async () => {
    for (const tag of ["owner", "admin"]) {
      const e = enrolled[tag]; ok(e, `${tag}: not enrolled`);
      const codeAt = (off: number) => totp(base32Decode(e!.secret), Date.now() + off, { digits: e!.digits, periodSec: e!.periodSec, algo: e!.algo });
      const p = await signInPassword(ep, m.emailFor(tag), pw[tag]!); ok(!p.idToken && p.mfaPendingCredential && p.mfaEnrollmentId, `${tag}: password-only sign-in must not return a token`);
      const next = codeAt(e!.periodSec * 1000), bad = next === "000000" || codeAt(0) === "000000" ? "000001" : "000000";
      ok((await mfaSignInFinalize(ep, p.mfaPendingCredential!, p.mfaEnrollmentId!, bad)).status !== 200, `${tag}: a wrong code was accepted`);
      let g = await mfaSignInFinalize(ep, p.mfaPendingCredential!, p.mfaEnrollmentId!, next);
      if (g.status !== 200) { await sleep(e!.periodSec * 1000 - (Date.now() % (e!.periodSec * 1000)) + 1500); const p2 = await signInPassword(ep, m.emailFor(tag), pw[tag]!); g = await mfaSignInFinalize(ep, p2.mfaPendingCredential!, p2.mfaEnrollmentId!, codeAt(0)); }
      ok(g.status === 200 && g.idToken, `${tag}: right code refused (${g.code ?? g.status})`);
      ok(claims(g.idToken!).firebase?.sign_in_second_factor === "totp", `${tag}: token lacks the second factor`);
      tok[tag] = g.idToken!;
    }
  });
  await rec("A4 with the second factor staff are accepted (this also exercises portal-api's Auth read permission on every request)", async () => {
    ok((await call(tok.admin!, "GET", `${S(T.a)}/content`)).status === 200, "admin refused"); ok((await call(tok.owner!, "GET", `${S(T.a)}/content`)).status === 200, "owner refused");
  });
  await rec("A5 a token issued before 'revoke sessions' is rejected by the deployed API afterwards", async () => {
    const r = await login("cb"); ok((await call(r.idToken!, "GET", "/api/me")).status === 200, "fresh token refused");
    // The Admin SDK stamps the revocation with THIS machine's clock. If it runs behind Google's clock, "revoked at" would be before the token's auth_time and nothing would be revoked: wait until the local clock is past it.
    const authTime = (JSON.parse(Buffer.from(r.idToken!.split(".")[1]!, "base64url").toString()) as { auth_time: number }).auth_time; while (Date.now() / 1000 < authTime + 2) await sleep(500);
    const t0 = Date.now(); await auth.revokeRefreshTokens(uid.cb!);
    // Revocation is not instant everywhere: measure how long until the deployed API rejects the old token (hard limit 30 s), then keep the result.
    let x = await call(r.idToken!, "GET", "/api/me"); while (x.status !== 401 && Date.now() - t0 < 30_000) { await sleep(2000); x = await call(r.idToken!, "GET", "/api/me"); }
    observed.push(`A5 revoked token rejected after ${Math.round((Date.now() - t0) / 1000)} s`);
    ok(x.status === 401, `revoked token -> ${x.status} (still accepted after 30 s)`);
    tok.cb = (await login("cb")).idToken!;
  });

  // ================= B. upload, scan, clean (real Cloud Run services + real ClamAV)
  await rec("B1 browser rules: the bucket answers the CORS preflight for the portal origin and gives no grant to another origin", async () => {
    const init = await call(tok.ca!, "POST", `${S(T.a)}/assets`, { size: 1024 }); ok(init.status === 201, `init ${init.status}`);
    const url = init.json.data.upload.url as string;
    const good = await preflight(url, ORIGIN), bad = await preflight(url, "https://evil.example");
    observed.push(`B1 preflight portal origin -> ${good.status} allow=${good.allow ?? "-"}; other origin -> ${bad.status} allow=${bad.allow ?? "-"}`);
    ok(good.status === 200 && good.allow === ORIGIN, `portal origin: ${good.status} ${good.allow}`); ok(bad.allow !== "https://evil.example" && bad.allow !== "*", "another origin got a CORS grant");
  });
  await rec("B2 a normal photo: signed upload -> finalize (processed by the scan service) -> clean; quarantine copy gone; the API serves it", async () => {
    const img = await png(640, 480, "#2255aa"), up = await upload(tok.ca!, T.a, img), f = await up.finalize();
    observed.push(`B2 first finalize (cold or warm) took ${f.ms} ms -> ${f.status}`);
    ok(f.status === 200 && f.json?.data?.status === "clean", `finalize -> ${f.status} ${JSON.stringify(f.json?.data ?? f.json?.error).slice(0, 120)}`);
    ok((await sizeOf(Q, `${T.a}/${up.assetId}`)) === null, "quarantine copy still exists");
    const cleanSize = await sizeOf(C, `${T.a}/${up.assetId}.webp`); ok(cleanSize && cleanSize > 0, "no clean copy");
    const file = await call(tok.ca!, "GET", `${S(T.a)}/assets/${up.assetId}/file`); ok(file.status === 200 && file.type.includes("image/webp"), `file -> ${file.status} ${file.type}`);
    ok((await sharp(file.buf).metadata()).format === "webp", "served bytes are not a WebP"); firstClean = { assetId: up.assetId, ms: f.ms };
    const g = await up.finalize(); ok(g.status === 409, `finalize of a finished asset -> ${g.status}`);
  });
  await rec("B3 a second photo right after (warm): timing", async () => {
    const up = await upload(tok.ca!, T.a, await png(320, 240, "#aa5522")), f = await up.finalize(); observed.push(`B3 warm finalize took ${f.ms} ms -> ${f.json?.data?.status}`);
    ok(f.json?.data?.status === "clean", `finalize -> ${f.status}`);
  });
  await rec("B4 a raw EICAR file is NOT an image: rejected, nothing in clean", async () => {
    const up = await upload(tok.ca!, T.a, Buffer.from(eicar()) as Buffer), f = await up.finalize();
    observed.push(`B4 raw EICAR -> ${f.json?.data?.status} ${f.json?.data?.reason ?? ""}`);
    ok(f.json?.data?.status === "rejected", `expected rejected, got ${JSON.stringify(f.json?.data ?? f.json?.error)}`); ok((await sizeOf(C, `${T.a}/${up.assetId}.webp`)) === null, "something reached clean");
  });
  await rec("B5 a PNG carrying an EICAR tail: never ends up as an infected file in clean (caught by ClamAV, or re-encoded without the payload)", async () => {
    const bytes = Buffer.concat([await png(64, 48, "#222222"), Buffer.from(eicar())]), up = await upload(tok.ca!, T.a, bytes), f = await up.finalize();
    observed.push(`B5 PNG+EICAR -> ${f.json?.data?.status} ${f.json?.data?.reason ?? ""}`);
    const st = f.json?.data?.status; ok(st === "rejected" || st === "clean", `unexpected ${JSON.stringify(f.json?.data ?? f.json?.error)}`);
    if (st === "clean") { const [out] = await ctx.admin(C).file(`${T.a}/${up.assetId}.webp`).download(); ok(!out.includes(Buffer.from("EICAR-STANDARD-ANTIVIRUS")), "the payload survived re-encoding"); }
    else ok((await sizeOf(C, `${T.a}/${up.assetId}.webp`)) === null, "a rejected file reached clean");
  });
  await rec("B6 a declared size over the 5 MiB cap is refused at init (413); no slot is signed", async () => {
    const r = await call(tok.ca!, "POST", `${S(T.a)}/assets`, { size: 5 * 1024 * 1024 + 1 }); ok(r.status === 413 && !r.json?.data?.upload, `-> ${r.status}`);
  });

  // ================= E. isolation through the deployed system
  await rec("E1 client B cannot read, finalize or request an upload slot for client A's tenant or files (404/403)", async () => {
    ok(firstClean, "B2 did not produce an asset");
    const a = firstClean!.assetId, bad = (s: number) => s === 403 || s === 404;
    ok(bad((await call(tok.cb!, "GET", `${S(T.a)}/assets/${a}/file`)).status), "client B read A's file");
    ok(bad((await call(tok.cb!, "POST", `${S(T.a)}/assets/${a}/finalize`)).status), "client B finalized A's asset");
    ok(bad((await call(tok.cb!, "POST", `${S(T.a)}/assets`, { size: 1000 })).status), "client B got a slot in A's tenant");
    ok(bad((await call(tok.cb!, "GET", `${S(T.a)}/content`)).status), "client B read A's content");
    // the same asset id under B's own tenant path must not exist either
    ok(bad((await call(tok.cb!, "GET", `${S(T.b)}/assets/${a}/file`)).status), "A's asset id resolves under B");
  });

  // ================= F. the scan service is private
  await rec("F1 the scan service refuses anonymous callers, and also portal-livecheck's own valid Google token (not portal-api)", async () => {
    const anonGet = await call(null, "GET", "/", undefined, ctx.scanUrl), anonPost = await call(null, "POST", "/scan", { tenantId: T.a, assetId: randomUUID(), limit: 10, checkHead: true }, ctx.scanUrl);
    observed.push(`F1 anonymous GET / -> ${anonGet.status}; anonymous POST /scan -> ${anonPost.status}`);
    ok(anonGet.status === 403 && anonPost.status === 403, `anonymous: ${anonGet.status}/${anonPost.status}`);
    const t = await ctx.livecheckScanToken(); if (!t) throw new NotTested("could not mint a Google ID token for portal-livecheck (no code path changed)");
    const withTok = await call(t, "POST", "/scan", { tenantId: T.a, assetId: randomUUID(), limit: 10, checkHead: true }, ctx.scanUrl);
    observed.push(`F1 POST /scan with a valid Google token of ANOTHER account -> ${withTok.status}`);
    ok(withTok.status === 403, `another account: ${withTok.status}`);
  });
  await rec("F2 the API refuses anonymous callers and bad tokens (401)", async () => {
    ok((await call(null, "GET", "/api/me")).status === 401, "anonymous /api/me"); ok((await call("not-a-token", "GET", "/api/me")).status === 401, "garbage token");
    ok((await call(null, "POST", `${S(T.a)}/assets`, { size: 10 })).status === 401, "anonymous init");
  });

  // ================= D. fail-closed against the REAL scan service (temporary IAM change, restored immediately)
  await rec("D1 FAIL CLOSED: with portal-api's invoker permission removed, finalize ends as scan_failed and nothing reaches clean; after the restore the same asset is processed", async () => {
    let failedAsset: Awaited<ReturnType<typeof upload>> | undefined; ctx.markInvokerTouched();
    try {
      await ctx.invoker.ensure(false); ok(!(await ctx.invoker.present()), "the binding is still present after removal");
      for (let i = 0; i < 8 && !failedAsset; i++) { // IAM changes take a little while to reach Cloud Run's front end: until then an attempt may still be served
        const up = await upload(tok.ca!, T.a, await png(200 + i, 150, "#33aa66")), f = await up.finalize(), st = String(f.json?.data?.status ?? f.json?.error?.code ?? f.status);
        observed.push(`D1 attempt ${i + 1} (invoker removed) -> ${st}`);
        if (st === "scan_failed") failedAsset = up; else { ok(st === "clean", `unexpected ${st}`); await sleep(15_000); }
      }
    } finally { await ctx.invoker.ensure(true); }
    ok(await ctx.invoker.present(), "the invoker binding was NOT restored");
    ok(failedAsset, "no attempt ended as scan_failed within the window (the removal may not have taken effect)");
    ok((await sizeOf(C, `${T.a}/${failedAsset!.assetId}.webp`)) === null, "something reached clean while the scan was unavailable"); ok((await sizeOf(Q, `${T.a}/${failedAsset!.assetId}`)) !== null, "the quarantined file vanished");
    let again = ""; for (let i = 0; i < 8; i++) { const f = await failedAsset!.finalize(); again = String(f.json?.data?.status ?? f.json?.error?.code ?? f.status); observed.push(`D1 attempt after restore ${i + 1} -> ${again}`); if (again === "clean") break; await sleep(15_000); }
    ok(again === "clean", `after the restore the asset did not become clean (${again})`);
  });

  // ================= G. trust proxy: which address does the API count for rate limiting?
  await rec("G1 the per-IP rate-limit counter cannot be chosen by the caller (spoofed X-Forwarded-For is ignored)", async () => {
    const snap = async () => new Map((await db.collection("rateLimits").get()).docs.map(d => [d.id, (d.data() as { count: number }).count]));
    const probe = async (label: string, base: string, xff?: string) => {
      const before = await snap(); await call(tok.ca!, "POST", "/api/invitations/claim", {}, base, xff ? { "x-forwarded-for": xff } : {}); const after = await snap();
      const hit = [...after].filter(([id, n]) => n > (before.get(id) ?? 0)).map(([id]) => id).filter(id => id !== limiterDoc("inviteClaim", uid.ca!)); observed.push(`G1 ${label}: counters touched = ${hit.length}`); return hit;
    };
    const spoofA = "203.0.113.7", spoofB = "198.51.100.9";
    const a = await probe("spoof A via front door", ctx.web, spoofA), b = await probe("spoof B via front door", ctx.web, spoofB), n = await probe("no header via front door", ctx.web), d = await probe("no header, direct run.app", ctx.direct);
    ok(a.length === 1 && b.length === 1 && n.length === 1, "could not identify the per-IP counter (rate limiter may have changed)");
    const spoofed = [limiterDoc("inviteClaimIp", spoofA), limiterDoc("inviteClaimIp", spoofB)];
    ok(!spoofed.includes(a[0]!) && !spoofed.includes(b[0]!), "the counter key IS the spoofed address: PORTAL_TRUST_PROXY is too high");
    ok(a[0] === b[0] && b[0] === n[0], "the counter key changes with the spoofed header (it must not)");
    observed.push(`G1 front-door counter equals direct run.app counter: ${d.length === 1 && d[0] === n[0]} (equal = both see the same client address)`);
  });

  // ================= H. what cannot be tested yet
  await rec("H1 account backup (needs the backup bucket zone that arrives with E4) fails safely, without leaking detail", async () => {
    const r = await call(tok.owner!, "POST", "/api/accounts/backup"); observed.push(`H1 /api/accounts/backup -> ${r.status} ${r.json?.error?.code ?? ""}`);
    if (r.status === 201) return; // the backup zone exists now (E4/production): success is correct; what it contains is checked by the E4 run
    ok(r.status >= 400, `unexpected success ${r.status}`); ok(!/bucket|stack|gserviceaccount/i.test(JSON.stringify(r.json ?? {})), "the error leaked detail");
    throw new NotTested(`backup is not available in the pilot until E4 (answered ${r.status}); users.create/users.update of portalApiAuth are therefore NOT exercised, users.get is (A4)`);
  });
  return { results, observed };
}
