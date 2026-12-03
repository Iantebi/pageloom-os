import { randomBytes, randomUUID } from "node:crypto";
import { request as httpsRequest } from "node:https";
import type { AddressInfo } from "node:net";
import type { Bucket } from "@google-cloud/storage";
import sharp from "sharp";
import type { Auth } from "firebase-admin/auth";
import type { Firestore } from "firebase-admin/firestore";
import { LIMITS } from "../src/media.js";
import { createUploadSlots } from "../src/upload-url.js";
import type { RunManifest } from "./manifest.js";
import { type Endpoints, signInPassword } from "./rest.js";
import { RoutedStore } from "./routed-store.js";
import { BUCKETS, type BucketOf } from "./storage-cleanup.js";

export interface StorageCtx {
  projectId: string; endpoints: Endpoints; manifest: RunManifest; auth: Auth; db: Firestore; log: (line: string) => void;
  admin: BucketOf; asApi: BucketOf; asScan: BucketOf; // the same three buckets, accessed as three different identities
}
export interface Result { name: string; ok: boolean; detail?: string }

const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));
const ok = (cond: unknown, msg: string) => { if (!cond) throw new Error(msg); };
const password = () => `Aa1-${randomBytes(18).toString("base64url")}`; // never printed or stored
const GCS = "https://storage.googleapis.com";
const SCHEMA = { headline: { type: "text", maxLength: 60, required: true, clientEditable: true }, hero: { type: "image", maxLength: 0, clientEditable: true } };
const ORIGIN_OK = "https://pageloom-portal-pilot.web.app", ORIGIN_BAD = "https://evil.example";

/** One PUT to a signed URL (no credentials, like a browser). Returns only status + Google's error code: never the URL. */
async function putTo(url: string, headers: Record<string, string>, body: Buffer) {
  const r = await fetch(url, { method: "PUT", headers, body: new Uint8Array(body) });
  const text = await r.text().catch(() => "");
  return { status: r.status, code: /<Code>([^<]+)<\/Code>/.exec(text)?.[1] ?? "" };
}
const plain = async (url: string, headers: Record<string, string> = {}) => { const r = await fetch(url, { headers }); await r.arrayBuffer().catch(() => undefined); return r.status; };
/** Raw HTTPS OPTIONS with an Origin header (fetch may not set Origin). */
function preflight(path: string, origin: string): Promise<{ status: number; headers: Record<string, string | string[] | undefined> }> {
  return new Promise((resolve, reject) => {
    const req = httpsRequest({ host: "storage.googleapis.com", path, method: "OPTIONS", headers: { origin, "access-control-request-method": "PUT", "access-control-request-headers": "content-type,x-goog-content-length-range,x-goog-if-generation-match" } }, res => { res.resume(); res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers })); });
    req.on("error", reject); req.end();
  });
}
async function sizeOf(bucket: Bucket, key: string): Promise<number | null> {
  try { const [m] = await bucket.file(key).getMetadata(); return Number(m.size); } catch (e) { if ((e as { code?: number }).code === 404) return null; throw e; }
}
const generationOf = async (bucket: Bucket, key: string) => (await bucket.file(key).getMetadata())[0].generation;
async function denied(fn: () => Promise<unknown>, what: string) {
  try { await fn(); } catch (e) { const c = (e as { code?: number }).code; if (c === 403 || c === 401) return; throw new Error(`${what}: expected 403, got ${String(c ?? (e as Error).message).slice(0, 80)}`); }
  throw new Error(`${what}: was ALLOWED but must be denied`);
}
const png = (w: number, h: number, c: string) => sharp({ create: { width: w, height: h, channels: 3, background: c } }).png().toBuffer();

export async function runStorageChecks(ctx: StorageCtx): Promise<Result[]> {
  const { createApp } = await import("../src/app.js");
  const { testMarkerScanner } = await import("../src/storage.js");
  const { GcsStore } = await import("../src/gcs-store.js");
  const { m, auth, db, endpoints: ep } = { ...ctx, m: ctx.manifest };
  const Q = BUCKETS.quarantine, C = BUCKETS.clean, P = BUCKETS.published;
  const results: Result[] = [];
  const observed: string[] = [];
  const rec = async (name: string, fn: () => Promise<void>) => {
    const t0 = Date.now();
    try { await fn(); results.push({ name, ok: true }); ctx.log(`  PASS  (${Date.now() - t0} ms)  ${name}`); }
    catch (e) { const detail = (e as Error).message.slice(0, 240); results.push({ name, ok: false, detail }); ctx.log(`  FAIL  (${Date.now() - t0} ms)  ${name} :: ${detail}`); }
  };

  // ---- seed: two tenants, one client each (registered in the journal BEFORE anything is written)
  const T = { a: m.tenantFor("a"), b: m.tenantFor("b") }, pw: Record<string, string> = {}, uid: Record<string, string> = {};
  for (const id of Object.values(T)) { m.trackTenant(id); await db.doc(`tenants/${id}`).set({ name: `Livecheck ${id}`, status: "active" }); await db.doc(`tenants/${id}/sites/main`).set({ schema: SCHEMA }); }
  for (const [tag, t] of [["ca", T.a], ["cb", T.b]] as const) {
    const email = m.emailFor(tag); pw[tag] = password(); m.expectEmail(email);
    const u = await auth.createUser({ email, password: pw[tag], emailVerified: true }); m.trackUser(u.uid, email); uid[tag] = u.uid;
    await db.doc(`members/${u.uid}`).set({ role: "client", tenantIds: [t] });
  }
  const login = async (tag: string) => { const r = await signInPassword(ep, m.emailFor(tag), pw[tag]!); ok(r.idToken, `${tag}: sign-in failed (${r.code ?? r.status})`); return r.idToken!; };
  const tok = { ca: await login("ca"), cb: await login("cb") };

  // ---- the API in front of the REAL buckets: signed uploads (portal-api identity), processing/reading routed by identity
  const apiStore = new GcsStore(BUCKETS, ctx.asApi as never), scanStore = new GcsStore(BUCKETS, ctx.asScan as never);
  const server = createApp({ store: new RoutedStore(apiStore, scanStore), scanner: testMarkerScanner, uploads: createUploadSlots({ bucket: ctx.asApi(Q) as never }), mfaMode: "staff" }).listen(0, "127.0.0.1");
  await new Promise<void>(res => server.once("listening", () => res()));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call = async (token: string, method: string, path: string, body?: unknown) => {
    const r = await fetch(base + path, { method, headers: { authorization: `Bearer ${token}`, ...(body !== undefined ? { "content-type": "application/json" } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
    const buf = Buffer.from(await r.arrayBuffer()); let json: any = null; try { json = JSON.parse(buf.toString()); } catch { /* binary */ }
    return { status: r.status, json, buf, type: r.headers.get("content-type") ?? "" };
  };
  const S = (t: string) => `/api/tenants/${t}/sites/main`;
  const slots = (ttlSeconds?: number) => createUploadSlots({ bucket: ctx.asApi(Q) as never, ttlSeconds });
  const newKey = (sub = "") => `${T.a}/${sub}${randomUUID()}`;
  const slotFor = async (declaredSize: number, ttl?: number, key = newKey()) => { const id = key.split("/").pop()!, tenant = key.split("/")[0]!; ok(key.split("/").length === 2, "slot keys have two segments"); return { key, slot: await slots(ttl).create({ tenantId: tenant, assetId: id, declaredSize }) }; };

  try {
    // ================= A. signed uploads against the real bucket (anonymous HTTP, like a browser)
    const exact = await slotFor(2048); let exactGeneration: unknown;
    await rec("A1 a PUT of exactly the declared size is accepted and the object has that size", async () => {
      const r = await putTo(exact.slot.url, exact.slot.headers, Buffer.alloc(2048, 1)); ok(r.status === 200, `status ${r.status} ${r.code}`);
      ok((await sizeOf(ctx.admin(Q), exact.key)) === 2048, "wrong stored size"); exactGeneration = await generationOf(ctx.admin(Q), exact.key);
    });
    await rec("A2 ONE BYTE over the declared size is rejected by the bucket (400) and no object is created", async () => {
      const { key, slot } = await slotFor(2048); const r = await putTo(slot.url, slot.headers, Buffer.alloc(2049, 1)); observed.push(`A2 +1 byte -> ${r.status} ${r.code}`);
      ok(r.status === 400, `expected 400, got ${r.status} ${r.code}`); ok((await sizeOf(ctx.admin(Q), key)) === null, "an object was created");
    });
    await rec("A3 an empty body is rejected (range starts at 1) and no object is created", async () => {
      const { key, slot } = await slotFor(2048); const r = await putTo(slot.url, slot.headers, Buffer.alloc(0)); observed.push(`A3 empty body -> ${r.status} ${r.code}`);
      ok(r.status === 400, `expected 400, got ${r.status} ${r.code}`); ok((await sizeOf(ctx.admin(Q), key)) === null, "an object was created");
    });
    await rec("A4 the real 5 MiB cap: exactly 5 MiB accepted, 5 MiB + 1 byte rejected (400)", async () => {
      const okSlot = await slotFor(LIMITS.maxBytes), overSlot = await slotFor(LIMITS.maxBytes);
      const over = await putTo(overSlot.slot.url, overSlot.slot.headers, Buffer.alloc(LIMITS.maxBytes + 1, 2)); observed.push(`A4 5MiB+1 -> ${over.status} ${over.code}`);
      ok(over.status === 400, `5 MiB + 1: expected 400, got ${over.status} ${over.code}`); ok((await sizeOf(ctx.admin(Q), overSlot.key)) === null, "oversized object was created");
      const exactMax = await putTo(okSlot.slot.url, okSlot.slot.headers, Buffer.alloc(LIMITS.maxBytes, 3)); ok(exactMax.status === 200, `exactly 5 MiB: ${exactMax.status} ${exactMax.code}`);
      ok((await sizeOf(ctx.admin(Q), okSlot.key)) === LIMITS.maxBytes, "stored size differs");
    });
    await rec("A5 tampering with what was signed fails: range removed, range enlarged, other content type, precondition removed", async () => {
      const cases: [string, (h: Record<string, string>) => Record<string, string>][] = [
        ["range removed", ({ "x-goog-content-length-range": _r, ...h }) => h],
        ["range enlarged", h => ({ ...h, "x-goog-content-length-range": "1,6291456" })],
        ["other content type", h => ({ ...h, "content-type": "text/html" })],
        ["precondition removed", ({ "x-goog-if-generation-match": _p, ...h }) => h],
      ];
      for (const [label, mutate] of cases) {
        const { key, slot } = await slotFor(2048); const r = await putTo(slot.url, mutate(slot.headers), Buffer.alloc(100, 4)); observed.push(`A5 ${label} -> ${r.status} ${r.code}`);
        ok(r.status >= 400 && r.status < 500, `${label}: expected a 4xx, got ${r.status}`); ok((await sizeOf(ctx.admin(Q), key)) === null, `${label}: an object was created`);
      }
    });
    await rec("A6 a second PUT to the same slot fails (no overwrite, 412) and the first object is unchanged", async () => {
      const r = await putTo(exact.slot.url, exact.slot.headers, Buffer.alloc(2048, 9)); observed.push(`A6 second PUT -> ${r.status} ${r.code}`);
      ok(r.status === 412, `expected 412, got ${r.status} ${r.code}`); ok((await generationOf(ctx.admin(Q), exact.key)) === exactGeneration, "the object was replaced");
    });
    await rec("A7 the signature is bound to its object path (same signature, another path: rejected) and to PUT (a GET with the URL: rejected)", async () => {
      const { key, slot } = await slotFor(2048), other = newKey();
      const moved = await putTo(slot.url.replace(key, other), slot.headers, Buffer.alloc(100, 5)); observed.push(`A7 other path -> ${moved.status} ${moved.code}`);
      ok(moved.status >= 400 && moved.status < 500, `other path: ${moved.status}`); ok((await sizeOf(ctx.admin(Q), other)) === null && (await sizeOf(ctx.admin(Q), key)) === null, "an object was created");
      const g = await plain(exact.slot.url); observed.push(`A7 GET with PUT url -> ${g}`); ok(g >= 400 && g < 500, `GET with the PUT url: ${g}`);
    });
    await rec("A8 an expired URL is rejected (3-second slot, used after 6 seconds)", async () => {
      const { key, slot } = await slotFor(2048, 3); await sleep(6000);
      const r = await putTo(slot.url, slot.headers, Buffer.alloc(100, 6)); observed.push(`A8 expired -> ${r.status} ${r.code}`);
      ok(r.status === 400 || r.status === 403, `expected 400/403, got ${r.status} ${r.code}`); ok((await sizeOf(ctx.admin(Q), key)) === null, "an object was created");
    });
    await rec("A9 the API refuses an over-cap request (413) and signs nothing", async () => {
      const before = (await ctx.admin(Q).getFiles({ prefix: `${T.a}/`, versions: true }))[0].length;
      const r = await call(tok.ca, "POST", `${S(T.a)}/assets`, { size: LIMITS.maxBytes + 1 }); ok(r.status === 413 && !r.json?.data?.upload, `status ${r.status}`);
      ok((await ctx.admin(Q).getFiles({ prefix: `${T.a}/`, versions: true }))[0].length === before, "the bucket changed");
    });
    await rec("A10 CORS: the portal origin may PUT with the signed headers, another origin gets no CORS grant", async () => {
      const path = `/${Q}/${newKey()}`, good = await preflight(path, ORIGIN_OK), bad = await preflight(path, ORIGIN_BAD);
      ok(good.headers["access-control-allow-origin"] === ORIGIN_OK, `allowed origin: ${String(good.headers["access-control-allow-origin"])} (status ${good.status})`);
      const allowed = String(good.headers["access-control-allow-headers"] ?? "").toLowerCase(); ok(allowed.includes("x-goog-content-length-range") && allowed.includes("content-type"), `allowed headers: ${allowed}`);
      ok(!bad.headers["access-control-allow-origin"], "another origin got a CORS grant");
    });

    // ================= C. tenant separation through the full chain (API + Firestore + Auth + real buckets)
    const asset: Record<string, string> = {}, pic = { ca: await png(64, 48, "#2255aa"), cb: await png(80, 60, "#aa5522") };
    await rec("C1 both clients upload through signed URLs; processing runs under the scan identity; each reads its own image back through the API", async () => {
      for (const [tag, t] of [["ca", T.a], ["cb", T.b]] as const) {
        const init = await call(tok[tag], "POST", `${S(t)}/assets`, { size: pic[tag].length }); ok(init.status === 201 && init.json.data.upload, `${tag}: init ${init.status}`);
        const { assetId, upload } = init.json.data; asset[tag] = assetId;
        const up = await putTo(upload.url, upload.headers, pic[tag]); ok(up.status === 200, `${tag}: direct upload ${up.status} ${up.code}`);
        const fin = await call(tok[tag], "POST", `${S(t)}/assets/${assetId}/finalize`); ok(fin.json?.data?.status === "clean", `${tag}: finalize -> ${JSON.stringify(fin.json).slice(0, 120)}`);
        const file = await call(tok[tag], "GET", `${S(t)}/assets/${assetId}/file`); ok(file.status === 200 && file.type.includes("image/webp"), `${tag}: read ${file.status}`);
        const meta = await sharp(file.buf).metadata(); ok(meta.width === (tag === "ca" ? 64 : 80), `${tag}: the returned image is not its own (width ${meta.width})`);
      }
    });
    await rec("C2 a client cannot read, finalize or even request an upload slot for the other tenant's files (404/403, nothing created)", async () => {
      const bBefore = (await ctx.admin(Q).getFiles({ prefix: `${T.b}/`, versions: true }))[0].length;
      for (const [method, path, body] of [["GET", `${S(T.a)}/assets/${asset.cb}`], ["GET", `${S(T.a)}/assets/${asset.cb}/file`], ["GET", `${S(T.b)}/assets/${asset.cb}/file`], ["POST", `${S(T.b)}/assets/${asset.cb}/finalize`], ["POST", `${S(T.b)}/assets`, { size: 100 }], ["DELETE", `${S(T.b)}/assets/${asset.cb}`]] as const) {
        const r = await call(tok.ca, method, path, body); ok([403, 404].includes(r.status), `A -> ${method} ${path.replace(/[0-9a-f-]{36}/g, "<id>")}: ${r.status}`);
      }
      ok((await ctx.admin(Q).getFiles({ prefix: `${T.b}/`, versions: true }))[0].length === bBefore, "an object appeared under the other tenant's prefix");
      const r2 = await call(tok.cb, "GET", `${S(T.b)}/assets/${asset.ca}/file`); ok([403, 404].includes(r2.status), `B -> A's asset: ${r2.status}`);
    });
    await rec("C3 publish: each tenant's published files are its own only, and no prefix or key crosses over in any bucket", async () => {
      for (const [tag, t] of [["ca", T.a], ["cb", T.b]] as const) {
        ok((await call(tok[tag], "PUT", `${S(t)}/draft`, { expectedVersion: 0, values: { headline: `Hello ${tag}`, hero: asset[tag] } })).status === 200, `${tag}: draft`);
        const pub = await call(tok[tag], "POST", `${S(t)}/publish`); ok(pub.status === 201, `${tag}: publish ${pub.status} ${JSON.stringify(pub.json).slice(0, 100)}`);
      }
      const keys = async (b: string, prefix: string) => (await ctx.admin(b).getFiles({ prefix, versions: true }))[0].map(f => f.name);
      const pa = await keys(P, `${T.a}/`), pb = await keys(P, `${T.b}/`);
      ok(pa.includes(`${T.a}/main/latest.json`) && pa.includes(`${T.a}/main/v1.json`) && pa.includes(`${T.a}/main/v1/${asset.ca}.webp`), `A's published set: ${pa.join(",")}`);
      ok(pa.every(k => !k.includes(asset.cb!)) && pb.every(k => !k.includes(asset.ca!)), "a published key references the other tenant's asset");
      for (const b of [Q, C, P]) for (const f of (await ctx.admin(b).getFiles({ versions: true }))[0]) { const k = f.name; if (!(k.startsWith(`${T.a}/`) || k.startsWith(`${T.b}/`))) continue; const own = k.startsWith(`${T.a}/`) ? T.a : T.b, otherAsset = own === T.a ? asset.cb! : asset.ca!; ok(!k.includes(otherAsset), `${b}: ${own} holds a key naming the other tenant's asset`); }
    });

    // ================= B. direct access (no API): anonymous callers and Firebase tokens
    await rec("B1 anonymous callers cannot read or list quarantine or clean, even objects that exist", async () => {
      const cleanKey = `${T.a}/${asset.ca}.webp`, qKey = exact.key;
      for (const [b, k] of [[Q, qKey], [C, cleanKey]] as const) { const g = await plain(`${GCS}/${b}/${k}`), l = await plain(`${GCS}/storage/v1/b/${b}/o`); observed.push(`B1 ${b.split("-").pop()} anon GET ${g}, LIST ${l}`); ok(g === 401 || g === 403, `${b}: anonymous GET ${g}`); ok(l === 401 || l === 403, `${b}: anonymous LIST ${l}`); }
    });
    await rec("B2 a Firebase ID token is NOT a storage credential (own or foreign object, quarantine or clean): 401/403", async () => {
      for (const tag of ["ca", "cb"] as const) for (const [b, k] of [[Q, exact.key], [C, `${T.a}/${asset.ca}.webp`], [C, `${T.b}/${asset.cb}.webp`]] as const) {
        const s = await plain(`${GCS}/${b}/${k}`, { authorization: `Bearer ${tok[tag]}` }); ok(s === 401 || s === 403, `${tag} token on ${b.split("-").pop()}/${k.slice(0, 12)}...: ${s}`);
      }
    });
    await rec("B3 published: a file can be opened by its URL (200, the real artifact) but the bucket cannot be listed, and private-only keys are not exposed", async () => {
      const a = await fetch(`${GCS}/${P}/${T.a}/main/v1.json`); ok(a.status === 200, `artifact GET ${a.status}`);
      const art = (await a.json()) as { version?: number; values?: { headline?: string } }; ok(art.version === 1 && art.values?.headline === "Hello ca", "unexpected artifact content");
      ok((await plain(`${GCS}/${P}/${T.a}/main/latest.json`)) === 200, "latest.json not readable");
      const l1 = await plain(`${GCS}/storage/v1/b/${P}/o`), l2 = await plain(`${GCS}/${P}`); observed.push(`B3 published LIST json ${l1}, xml ${l2}`); ok((l1 === 401 || l1 === 403) && (l2 === 401 || l2 === 403), `anonymous LIST: ${l1}/${l2}`);
      ok((await plain(`${GCS}/${P}/${T.a}/${asset.ca}`)) === 404 && (await plain(`${GCS}/${P}/${T.a}/${asset.ca}.webp`)) === 404, "a clean/quarantine key is visible under published");
      const perm = (await (await fetch(`${GCS}/storage/v1/b/${P}/iam/testPermissions?permissions=storage.objects.get&permissions=storage.objects.list&permissions=storage.objects.create&permissions=storage.objects.delete`)).json()) as { permissions?: string[] };
      ok(JSON.stringify(perm.permissions ?? []) === JSON.stringify(["storage.objects.get"]), `the public holds: ${JSON.stringify(perm.permissions)}`);
    });

    // ================= D. service-account boundaries (direct calls, each as its own identity)
    await rec("D1 portal-api: may create in quarantine and read/overwrite published; may NOT read quarantine, write or delete clean", async () => {
      const k = `${T.a}/boundary/api-${randomUUID()}`, kp = `${T.a}/boundary/pub-${randomUUID()}`;
      await ctx.asApi(Q).file(k).save(Buffer.from("x"), { resumable: false }); // allowed: objectCreator
      await denied(() => ctx.asApi(Q).file(k).getMetadata(), "api read quarantine");
      await denied(() => ctx.asApi(C).file(`${T.a}/boundary/x`).save(Buffer.from("x"), { resumable: false }), "api write clean");
      await ctx.asScan(C).file(`${T.a}/boundary/scan-made`).save(Buffer.from("clean"), { resumable: false });
      ok((await ctx.asApi(C).file(`${T.a}/boundary/scan-made`).download())[0].toString() === "clean", "api could not read clean"); // allowed: objectViewer
      await denied(() => ctx.asApi(C).file(`${T.a}/boundary/scan-made`).delete(), "api delete clean");
      await ctx.asApi(P).file(kp).save(Buffer.from("1"), { resumable: false }); await ctx.asApi(P).file(kp).save(Buffer.from("2"), { resumable: false }); // allowed, incl. overwrite
    });
    await rec("D2 portal-scan: may read/delete quarantine and create in clean; may NOT read clean, write or list published", async () => {
      const k = `${T.a}/boundary/scan-${randomUUID()}`;
      await ctx.admin(Q).file(k).save(Buffer.from("raw"), { resumable: false });
      ok((await ctx.asScan(Q).file(k).download())[0].toString() === "raw", "scan could not read quarantine"); await ctx.asScan(Q).file(k).delete(); // allowed: objectUser
      await denied(() => ctx.asScan(C).file(`${T.a}/boundary/scan-made`).download(), "scan read clean");
      await denied(() => ctx.asScan(P).file(`${T.a}/boundary/p`).save(Buffer.from("x"), { resumable: false }), "scan write published");
      await denied(() => ctx.asScan(P).getFiles({ prefix: `${T.a}/` }), "scan list published");
    });
    await rec("D3 neither storage service account can change bucket settings or read/change bucket IAM", async () => {
      for (const [who, of] of [["api", ctx.asApi], ["scan", ctx.asScan]] as const) for (const b of [Q, C, P]) {
        await denied(() => of(b).setMetadata({ labels: { livecheck: "x" } }), `${who} setMetadata ${b.split("-").pop()}`);
        await denied(() => of(b).iam.getPolicy(), `${who} getPolicy ${b.split("-").pop()}`);
      }
    });
  } finally {
    await new Promise<void>(res => server.close(() => res()));
  }
  for (const o of observed) ctx.log(`  observed: ${o}`);
  return results;
}
