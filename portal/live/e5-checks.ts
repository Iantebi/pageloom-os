import { randomBytes } from "node:crypto";
import sharp from "sharp";
import type { Auth } from "firebase-admin/auth";
import type { Firestore } from "firebase-admin/firestore";
import type { RunManifest } from "./manifest.js";
import { type Endpoints, mfaEnrollFinalize, mfaEnrollStart, mfaSignInFinalize, signInPassword } from "./rest.js";
import { BUCKETS, type BucketOf } from "./storage-cleanup.js";
import { base32Decode, totp } from "./totp.js";

/**
 * E5: a client's whole journey on the DEPLOYED system (real Identity Platform, real scan service with ClamAV, real signed uploads,
 * real hosting rewrite), with two dummy clients side by side, through https://pageloom-portal-pilot.web.app only:
 *   admin with a second factor -> client sign-in -> text edit -> image upload through the scanner -> preview (draft only) -> publish
 * and, throughout, that each client sees ONLY their own content. Everything is dummy data named "livecheck-<run>-*"; the cleanup
 * is the journaled one of the earlier live checks (every object generation under the run's tenants, Firestore, Auth).
 */
export interface E5Ctx {
  endpoints: Endpoints; manifest: RunManifest; auth: Auth; db: Firestore; log: (l: string) => void;
  admin: BucketOf; // portal-livecheck: used to look at objects and to seed; never to change what the system under test did
  web: string;
}
export interface Result { name: string; ok: boolean; detail?: string; status?: "not-tested" }

const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));
const ok = (cond: unknown, msg: string) => { if (!cond) throw new Error(msg); };
// Random dummy password, never printed. Alphabet without look-alike characters (0/O, 1/l/I) and without '-' '_' at the edges, so a person can type it from the file.
const ALPHABET = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const password = () => `Aa1${Array.from(randomBytes(20), b => ALPHABET[b % ALPHABET.length]).join("")}`;
// A landing-page schema with friendly names, short help, page areas and preview places, so the browser check shows the real client panel.
const bi = (he: string, en: string) => ({ he, en }), OPEN = bi("אזור פתיחה", "Opening area");
const SCHEMA = {
  headline: { type: "text", maxLength: 60, required: true, clientEditable: true, label: bi("כותרת ראשית", "Main headline"), help: bi("הכותרת הגדולה בראש הדף. עדיף משפט קצר וברור.", "The big title at the top of the page."), group: OPEN, previewRole: "hero-title" },
  subtitle: { type: "text", maxLength: 120, clientEditable: true, label: bi("כותרת משנה", "Subheadline"), group: OPEN, previewRole: "hero-subtitle" },
  hero: { type: "image", maxLength: 0, clientEditable: true, label: bi("תמונה ראשית", "Main image"), group: OPEN, previewRole: "hero-image" },
  ctaText: { type: "text", maxLength: 30, clientEditable: true, label: bi("טקסט הכפתור", "Button text"), group: OPEN, previewRole: "hero-cta-text" },
  cta: { type: "link", maxLength: 200, clientEditable: true, label: bi("קישור לכפתור", "Button link"), group: OPEN, previewRole: "hero-cta" },
  seoTitle: { type: "text", maxLength: 70, clientEditable: false, label: bi("כותרת SEO", "SEO title"), group: bi("הגדרות מתקדמות", "Advanced"), previewRole: "none" },
};
const png = (w: number, h: number, c: string) => sharp({ create: { width: w, height: h, channels: 3, background: c } }).png().toBuffer();
const claims = (t: string) => JSON.parse(Buffer.from(t.split(".")[1]!, "base64url").toString()) as { firebase?: { sign_in_second_factor?: string } };

export interface E5Account { label: string; email: string; password: string; tenantId: string; publicId?: string }
export async function runE5Checks(ctx: E5Ctx): Promise<{ results: Result[]; observed: string[]; accounts: E5Account[] }> {
  const { manifest: m, auth, db, endpoints: ep } = ctx;
  const results: Result[] = [], observed: string[] = [];
  const rec = async (name: string, fn: () => Promise<void>) => {
    const t0 = Date.now();
    try { await fn(); results.push({ name, ok: true }); ctx.log(`  PASS  (${Date.now() - t0} ms)  ${name}`); }
    catch (e) { const detail = (e as Error).message.slice(0, 260); results.push({ name, ok: false, detail }); ctx.log(`  FAIL  (${Date.now() - t0} ms)  ${name} :: ${detail}`); }
  };

  // ---- seed (journaled BEFORE it is written): two tenants, client A, client B, one admin on both
  const T = { a: m.tenantFor("a"), b: m.tenantFor("b") }, pw: Record<string, string> = {};
  const MARK = { a: `Headline A ${m.prefix}`.slice(0, 60), b: `Headline B ${m.prefix}`.slice(0, 60) };
  for (const id of Object.values(T)) { m.trackTenant(id); await db.doc(`tenants/${id}`).set({ name: `Livecheck ${id}`, status: "active" }); await db.doc(`tenants/${id}/sites/main`).set({ schema: SCHEMA }); }
  // public id mapping per site (what the public route resolves); removed again by cleanupRun
  const publicIds: Record<string, string> = {};
  for (const id of Object.values(T)) { const pid = randomBytes(24).toString("base64url"); await db.doc(`publicSites/${pid}`).create({ tenantId: id, siteId: "main", createdAt: new Date().toISOString() }); await db.doc(`tenants/${id}/sites/main`).set({ publicId: pid }, { merge: true }); publicIds[id] = pid; }
  const members = { ca: { role: "client", tenantIds: [T.a] }, cb: { role: "client", tenantIds: [T.b] }, admin: { role: "admin", tenantIds: [T.a, T.b] } } as const;
  for (const [tag, member] of Object.entries(members)) {
    const email = m.emailFor(tag); pw[tag] = password(); m.expectEmail(email);
    const u = await auth.createUser({ email, password: pw[tag], emailVerified: true }); m.trackUser(u.uid, email);
    await db.doc(`members/${u.uid}`).set(member);
  }
  const call = async (token: string | null, method: string, path: string, body?: unknown) => {
    const r = await fetch(ctx.web + path, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { "content-type": "application/json" } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
    const buf = Buffer.from(await r.arrayBuffer()); let json: any = null; try { json = JSON.parse(buf.toString()); } catch { /* binary */ }
    return { status: r.status, json, buf, type: r.headers.get("content-type") ?? "" };
  };
  const S = (t: string) => `/api/tenants/${t}/sites/main`;
  const exists = async (bucket: string, key: string) => (await ctx.admin(bucket).file(key).exists())[0];
  const text = async (bucket: string, key: string) => (await ctx.admin(bucket).file(key).download())[0].toString("utf8");
  const tok: Record<string, string> = {}, asset: Record<string, string> = {};

  // ================= A. sign-in
  await rec("A1 client A and client B sign in (password only); /api/me shows ONLY their own tenant; a wrong password gets no token", async () => {
    for (const k of ["ca", "cb"] as const) { const r = await signInPassword(ep, m.emailFor(k), pw[k]!); ok(r.idToken, `${k}: sign-in failed (${r.code ?? r.status})`); tok[k] = r.idToken!; }
    const bad = await signInPassword(ep, m.emailFor("ca"), "Wrong-pass-1!"); ok(!bad.idToken, "a wrong password returned a token");
    const a = JSON.stringify((await call(tok.ca!, "GET", "/api/me")).json?.data ?? {}), b = JSON.stringify((await call(tok.cb!, "GET", "/api/me")).json?.data ?? {});
    ok(a.includes(T.a) && !a.includes(T.b), "client A's tenant list is wrong"); ok(b.includes(T.b) && !b.includes(T.a), "client B's tenant list is wrong");
  });

  await rec("A2 admin: without a second factor the API refuses (403); after TOTP enrollment only password+code gives a token carrying the second factor; both tenants are listed", async () => {
    const r0 = await signInPassword(ep, m.emailFor("admin"), pw.admin!); ok(r0.idToken, `admin: sign-in failed (${r0.code ?? r0.status})`);
    const pre = await call(r0.idToken!, "GET", `${S(T.a)}/content`); ok(pre.status === 403, `staff token without second factor -> ${pre.status}`);
    const s = await mfaEnrollStart(ep, r0.idToken!); ok(s.status === 200 && s.secret && s.sessionInfo, `enroll start ${s.code ?? s.status}`);
    const at = (off: number) => totp(base32Decode(s.secret!), Date.now() + off, { digits: s.digits, periodSec: s.periodSec, algo: s.algo });
    const f = await mfaEnrollFinalize(ep, r0.idToken!, s.sessionInfo!, at(0)); ok(f.status === 200, `enroll finalize ${f.code ?? f.status}`);
    let token = "";
    for (let i = 0; i < 2 && !token; i++) {
      const p = await signInPassword(ep, m.emailFor("admin"), pw.admin!); ok(!p.idToken && p.mfaPendingCredential && p.mfaEnrollmentId, "password-only sign-in returned a token after enrollment");
      const g = await mfaSignInFinalize(ep, p.mfaPendingCredential!, p.mfaEnrollmentId!, i === 0 ? at(s.periodSec * 1000) : at(0));
      if (g.status === 200 && g.idToken) token = g.idToken; else await sleep(s.periodSec * 1000 - (Date.now() % (s.periodSec * 1000)) + 1500);
    }
    ok(token, "could not complete the second factor"); ok(claims(token).firebase?.sign_in_second_factor, "token has no second-factor claim");
    tok.admin = token;
    const me = JSON.stringify((await call(token, "GET", "/api/me")).json?.data ?? {}); ok(me.includes(T.a) && me.includes(T.b), "admin's tenant list is wrong");
  });

  // ================= B. each client: edit text, upload through the scanner, preview, publish
  const journey = async (k: "a" | "b") => {
    const t = T[k], who = k === "a" ? tok.ca! : tok.cb!, color = k === "a" ? "#2255aa" : "#aa5522";
    await rec(`B1 client ${k.toUpperCase()} edits the headline (saved as a draft; a staff-only field is refused)`, async () => {
      const first = await call(who, "GET", `${S(t)}/content`); ok(first.status === 200 && first.json.data.published === null, `content -> ${first.status}`);
      const v = first.json.data.draft.version as number;
      const put = await call(who, "PUT", `${S(t)}/draft`, { expectedVersion: v, values: { headline: MARK[k] } }); ok(put.status === 200, `draft -> ${put.status} ${put.json?.error?.code ?? ""}`);
      const staff = await call(who, "PUT", `${S(t)}/draft`, { expectedVersion: v + 1, values: { seoTitle: "not for clients" } }); ok(staff.status >= 400, `staff-only field accepted (${staff.status})`);
      const back = await call(who, "GET", `${S(t)}/content`); ok(back.json.data.draft.values.headline === MARK[k] && !JSON.stringify(back.json.data.draft).includes("not for clients"), "draft does not match what was saved");
    });
    await rec(`B2 client ${k.toUpperCase()} uploads a photo: signed upload to quarantine -> finalize (real scan service) -> clean WebP, quarantine copy gone`, async () => {
      const bytes = await png(640, 480, color);
      const init = await call(who, "POST", `${S(t)}/assets`, { size: bytes.length }); ok(init.status === 201, `init -> ${init.status} ${init.json?.error?.code ?? ""}`);
      const { assetId, upload: slot } = init.json.data as { assetId: string; upload: { url: string; headers: Record<string, string> } };
      const put = await fetch(slot.url, { method: "PUT", headers: slot.headers, body: new Uint8Array(bytes) }); await put.arrayBuffer().catch(() => undefined); ok(put.status === 200, `signed PUT -> ${put.status}`);
      const t0 = Date.now(), f = await call(who, "POST", `${S(t)}/assets/${assetId}/finalize`); observed.push(`B2 ${k.toUpperCase()} finalize took ${Date.now() - t0} ms -> ${f.json?.data?.status ?? f.status}`);
      ok(f.status === 200 && f.json?.data?.status === "clean", `finalize -> ${f.status} ${JSON.stringify(f.json?.data ?? f.json?.error).slice(0, 100)}`);
      ok(await exists(BUCKETS.clean, `${t}/${assetId}.webp`), "no clean object"); ok(!(await exists(BUCKETS.quarantine, `${t}/${assetId}`)), "quarantine copy still there");
      const file = await call(who, "GET", `${S(t)}/assets/${assetId}/file`); ok(file.status === 200 && file.type.includes("image/webp"), `file -> ${file.status} ${file.type}`);
      ok((await sharp(file.buf).metadata()).format === "webp", "served bytes are not a WebP"); asset[k] = assetId;
    });
    await rec(`B3 client ${k.toUpperCase()} previews: the draft (text + image) is visible to them, and NOTHING is public yet`, async () => {
      const c0 = await call(who, "GET", `${S(t)}/content`), v = c0.json.data.draft.version as number;
      ok((await call(who, "PUT", `${S(t)}/draft`, { expectedVersion: v, values: { headline: MARK[k], hero: asset[k] } })).status === 200, "draft with image refused");
      const c = (await call(who, "GET", `${S(t)}/content`)).json.data;
      ok(c.draft.values.headline === MARK[k] && c.draft.values.hero === asset[k], "preview data (draft) is incomplete"); ok(c.published === null, "something is published before publish");
      ok((await call(who, "GET", `${S(t)}/assets/${asset[k]}/file`)).status === 200, "draft image not served");
      ok(!(await exists(BUCKETS.published, `${t}/main/latest.json`)), "a public pointer exists before publish"); ok(!(await exists(BUCKETS.published, `${t}/main/v1.json`)), "a public version exists before publish");
    });
    await rec(`B4 client ${k.toUpperCase()} publishes: version 1 is live (content, public data files and image copy), with their own text only`, async () => {
      const p = await call(who, "POST", `${S(t)}/publish`); ok(p.status === 201 && p.json.data.version === 1, `publish -> ${p.status} ${p.json?.error?.code ?? ""}`);
      const c = (await call(who, "GET", `${S(t)}/content`)).json.data; ok(c.published.version === 1 && c.published.values.headline === MARK[k], "published content is wrong");
      ok(JSON.parse(await text(BUCKETS.published, `${t}/main/latest.json`)).version === 1, "latest.json does not point at version 1");
      const v1 = await text(BUCKETS.published, `${t}/main/v1.json`); ok(v1.includes(MARK[k]), "v1.json lacks the headline"); ok(await exists(BUCKETS.published, `${t}/main/v1/${asset[k]}.webp`), "published image copy missing");
      const other = k === "a" ? "b" : "a"; ok(!v1.includes(MARK[other]) && !v1.includes(asset[other] ?? "no-asset"), "the other client's content is in this one's public data");
    });
  };
  await journey("a"); await journey("b");

  // ================= C. isolation, in both directions, after both have published
  await rec("C1 client A and client B can NOT read, edit, publish, restore, upload to, freeze or audit each other's tenant, nor fetch each other's image; nothing changes", async () => {
    for (const [me, mine, ot, other] of [[tok.ca!, "a", T.b, "b"], [tok.cb!, "b", T.a, "a"]] as const) {
      const attempts: [string, string, unknown?][] = [
        ["GET", `${S(ot)}/content`], ["GET", `${S(ot)}/versions`], ["PUT", `${S(ot)}/draft`, { expectedVersion: 1, values: { headline: "HACKED" } }], ["POST", `${S(ot)}/publish`],
        ["POST", `${S(ot)}/restore/1`], ["POST", `${S(ot)}/assets`, { size: 1000 }], ["GET", `${S(ot)}/assets/${asset[other]}/file`], ["POST", `${S(ot)}/assets/${asset[other]}/finalize`],
        ["POST", `/api/tenants/${ot}/freeze`, { disabled: true }], ["GET", `/api/tenants/${ot}/audit`], ["POST", `/api/tenants/${ot}/backup`],
      ];
      for (const [method, path, body] of attempts) {
        const r = await call(me, method, path, body); ok([403, 404].includes(r.status), `${method} ${path} -> ${r.status}`);
        ok(!r.buf.toString().includes(MARK[other as "a" | "b"]), `${method} ${path} leaked the other client's text`);
      }
      // the other client's image id cannot be used on my own page either
      const mv = (await call(me, "GET", `${S(T[mine as "a" | "b"])}/content`)).json.data.draft.version as number;
      const smuggle = await call(me, "PUT", `${S(T[mine as "a" | "b"])}/draft`, { expectedVersion: mv, values: { hero: asset[other] } }); ok(smuggle.status >= 400, `another tenant's image id accepted (${smuggle.status})`);
    }
    for (const k of ["a", "b"] as const) { const c = (await call(k === "a" ? tok.ca! : tok.cb!, "GET", `${S(T[k])}/content`)).json.data; ok(c.published.values.headline === MARK[k] && c.published.version === 1 && c.draft.values.hero === asset[k], `tenant ${k} changed`); }
  });
  await rec("C2 the admin (with the second factor) sees both tenants, each with its own content; anonymous and garbage tokens get 401", async () => {
    for (const k of ["a", "b"] as const) { const c = await call(tok.admin!, "GET", `${S(T[k])}/content`); ok(c.status === 200 && c.json.data.published.values.headline === MARK[k], `admin read of ${k} -> ${c.status}`); }
    ok((await call(null, "GET", `${S(T.a)}/content`)).status === 401, "anonymous read"); ok((await call("garbage.token.value", "GET", `${S(T.a)}/content`)).status === 401, "garbage token");
  });
  await rec("C3 the public data of each tenant (what a website would be built from) holds only its own text and image", async () => {
    for (const [k, o] of [["a", "b"], ["b", "a"]] as const) {
      const latest = await text(BUCKETS.published, `${T[k]}/main/latest.json`), v1 = await text(BUCKETS.published, `${T[k]}/main/v1.json`);
      ok(v1.includes(MARK[k]) && v1.includes(asset[k]!), `${k}: own content missing`); ok(!(latest + v1).includes(MARK[o]) && !(latest + v1).includes(asset[o]!), `${k}: other client's content present`);
      const [files] = await ctx.admin(BUCKETS.published).getFiles({ prefix: `${T[k]}/`, autoPaginate: true }); ok(files.length > 0 && files.every(f => f.name.startsWith(`${T[k]}/`)), `${k}: unexpected objects`);
    }
  });
  // the two dummy CLIENT logins (no second factor) so a person can repeat the journey in a browser; the runner decides whether to keep them
  const accounts: E5Account[] = [{ label: "client A", email: m.emailFor("ca"), password: pw.ca!, tenantId: T.a, publicId: publicIds[T.a] }, { label: "client B", email: m.emailFor("cb"), password: pw.cb!, tenantId: T.b, publicId: publicIds[T.b] }];
  return { results, observed, accounts };
}
