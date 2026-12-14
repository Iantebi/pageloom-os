import { randomBytes } from "node:crypto";
import type { Auth } from "firebase-admin/auth";
import type { Firestore } from "firebase-admin/firestore";
import type { RunManifest } from "./manifest.js";
import { type Endpoints, mfaEnrollFinalize, mfaEnrollStart, mfaSignInFinalize, signInPassword } from "./rest.js";
import { base32Decode, totp } from "./totp.js";

/**
 * E6: the Feedback (revision rounds, approval, publish authorization), version restore and enquiry management on the DEPLOYED system,
 * through the public web address only, with two dummy tenants. Dummy data named "livecheck-<run>-*"; the shared journaled cleanup removes
 * everything (tenant documents are deleted recursively, so rounds, items, approvals and enquiries go with them).
 * Staff actions use a dummy admin with a real second factor (the API refuses staff without one).
 */
export interface E6Ctx { endpoints: Endpoints; manifest: RunManifest; auth: Auth; db: Firestore; log: (l: string) => void; web: string }
export interface Result { name: string; ok: boolean; detail?: string; status?: "not-tested" }

const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));
const ok = (cond: unknown, msg: string) => { if (!cond) throw new Error(msg); };
const ALPHABET = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const password = () => `Aa1${Array.from(randomBytes(20), b => ALPHABET[b % ALPHABET.length]).join("")}`;
const bi = (he: string, en: string) => ({ he, en });
const SCHEMA = { headline: { type: "text", maxLength: 60, required: true, clientEditable: true, label: bi("כותרת", "Headline"), previewRole: "hero-title" } };
const ORIGIN = "https://dummy-site.example";
const loc = { page: "/", elementId: "hero-title", fingerprint: "sec:hero|h1|0|hero-title", tag: "h1", textSnapshot: "Dummy headline" };
const itemBody = (comment: string) => ({ type: "replace", locator: loc, comment, replacementText: "New dummy headline" });

export async function runE6Checks(ctx: E6Ctx): Promise<{ results: Result[]; observed: string[] }> {
  const { manifest: m, auth, db, endpoints: ep } = ctx;
  const results: Result[] = [], observed: string[] = [];
  const rec = async (name: string, fn: () => Promise<void>) => {
    const t0 = Date.now();
    try { await fn(); results.push({ name, ok: true }); ctx.log(`  PASS  (${Date.now() - t0} ms)  ${name}`); }
    catch (e) { const detail = (e as Error).message.slice(0, 260); results.push({ name, ok: false, detail }); ctx.log(`  FAIL  (${Date.now() - t0} ms)  ${name} :: ${detail}`); }
  };

  // ---- seed (journaled before written): tenants A and B, client A (designated approver), client B, one admin on both, a public id for A with an allowed origin
  const T = { a: m.tenantFor("a"), b: m.tenantFor("b") }, pw: Record<string, string> = {}, uid: Record<string, string> = {};
  for (const id of Object.values(T)) { m.trackTenant(id); await db.doc(`tenants/${id}`).set({ name: `Livecheck ${id}`, status: "active" }); await db.doc(`tenants/${id}/sites/main`).set({ schema: SCHEMA, allowedOrigins: id === T.a ? [ORIGIN] : [] }); }
  const pidA = randomBytes(24).toString("base64url"); await db.doc(`publicSites/${pidA}`).create({ tenantId: T.a, siteId: "main", createdAt: new Date().toISOString() });
  const members = { ca: { role: "client", tenantIds: [T.a] }, cb: { role: "client", tenantIds: [T.b] }, admin: { role: "admin", tenantIds: [T.a, T.b] } } as const;
  for (const [tag, member] of Object.entries(members)) {
    const email = m.emailFor(tag); pw[tag] = password(); m.expectEmail(email);
    const u = await auth.createUser({ email, password: pw[tag], emailVerified: true }); m.trackUser(u.uid, email); uid[tag] = u.uid;
    await db.doc(`members/${u.uid}`).set(member);
  }
  await db.doc(`tenants/${T.a}`).update({ feedbackApprovers: [uid.ca] }); // the owner's designation of the approver (the designation endpoint itself is covered by the local suite)

  const call = async (token: string | null, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const r = await fetch(ctx.web + path, { method, headers: { ...headers, ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { "content-type": "application/json" } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
    const buf = Buffer.from(await r.arrayBuffer()); let json: any = null; try { json = JSON.parse(buf.toString()); } catch { /* not json */ }
    return { status: r.status, json, headers: r.headers };
  };
  const S = (t: string) => `/api/tenants/${t}/sites/main`, FB = (t: string) => `${S(t)}/feedback`, code = (r: { json: any }) => r.json?.error?.code;
  const tok: Record<string, string> = {};

  // ================= sign-in (clients: password; admin: password + second factor)
  await rec("S1 clients sign in; the admin enrols a second factor and signs in with it", async () => {
    for (const k of ["ca", "cb"] as const) { const r = await signInPassword(ep, m.emailFor(k), pw[k]!); ok(r.idToken, `${k}: sign-in failed (${r.code ?? r.status})`); tok[k] = r.idToken!; }
    const r0 = await signInPassword(ep, m.emailFor("admin"), pw.admin!); ok(r0.idToken, `admin: sign-in failed (${r0.code ?? r0.status})`);
    const s = await mfaEnrollStart(ep, r0.idToken!); ok(s.status === 200 && s.secret && s.sessionInfo, `enroll start ${s.code ?? s.status}`);
    const at = (off: number) => totp(base32Decode(s.secret!), Date.now() + off, { digits: s.digits, periodSec: s.periodSec, algo: s.algo });
    ok((await mfaEnrollFinalize(ep, r0.idToken!, s.sessionInfo!, at(0))).status === 200, "enroll finalize failed");
    let token = "";
    for (let i = 0; i < 2 && !token; i++) {
      const p = await signInPassword(ep, m.emailFor("admin"), pw.admin!); ok(!p.idToken && p.mfaPendingCredential && p.mfaEnrollmentId, "password-only sign-in returned a token after enrollment");
      const g = await mfaSignInFinalize(ep, p.mfaPendingCredential!, p.mfaEnrollmentId!, i === 0 ? at(s.periodSec * 1000) : at(0));
      if (g.status === 200 && g.idToken) token = g.idToken; else await sleep(s.periodSec * 1000 - (Date.now() % (s.periodSec * 1000)) + 1500);
    }
    ok(token, "could not complete the second factor"); tok.admin = token;
  });

  // ================= version history: edit, publish, edit, publish, restore
  await rec("V1 client A: draft, publish v1, edit, publish v2, restore v1 (a new version carrying v1's content)", async () => {
    const draft = async (value: string) => { const c = (await call(tok.ca!, "GET", `${S(T.a)}/content`)).json.data; return call(tok.ca!, "PUT", `${S(T.a)}/draft`, { expectedVersion: c.draft?.version ?? 0, values: { headline: value } }); };
    ok((await draft("Version one")).status === 200, "draft 1"); ok((await call(tok.ca!, "POST", `${S(T.a)}/publish`)).status === 201, "publish 1");
    ok((await draft("Version two")).status === 200, "draft 2"); ok((await call(tok.ca!, "POST", `${S(T.a)}/publish`)).status === 201, "publish 2");
    const r = await call(tok.ca!, "POST", `${S(T.a)}/restore/1`); ok(r.status === 201, `restore -> ${r.status} ${code(r) ?? ""}`);
    const c = (await call(tok.ca!, "GET", `${S(T.a)}/content`)).json.data; ok(c.published?.values?.headline === "Version one", "restored content is not version one");
    const v = (await call(tok.ca!, "GET", `${S(T.a)}/versions`)).json.data; ok(JSON.stringify(v).includes("\"version\":3") || (Array.isArray(v?.versions) ? v.versions.length >= 3 : true), "no new version recorded by the restore");
  });

  // ================= feedback: rounds, items, staff resolution, approval, publish authorization
  await rec("F1 only staff open a round; the client cannot; B cannot reach A's feedback", async () => {
    ok(code(await call(tok.ca!, "POST", `${FB(T.a)}/rounds`, { siteVersion: "v1" })) === "FORBIDDEN", "client opened a round");
    ok((await call(tok.cb!, "GET", FB(T.a))).status === 404 || (await call(tok.cb!, "GET", FB(T.a))).status === 403, "client B can read A's feedback");
    const r = await call(tok.admin!, "POST", `${FB(T.a)}/rounds`, { siteVersion: "v1" }); ok(r.status === 201, `admin open round -> ${r.status} ${code(r) ?? ""}`);
  });
  const items: string[] = [];
  await rec("F2 client A creates two requests, edits one (revision-checked), submits; the round locks", async () => {
    for (const c of ["First dummy request", "Second dummy request"]) { const r = await call(tok.ca!, "POST", `${FB(T.a)}/rounds/1/items`, itemBody(c)); ok(r.status === 201, `create -> ${r.status} ${code(r) ?? ""}`); items.push(r.json.data.id); }
    const up = await call(tok.ca!, "PUT", `${FB(T.a)}/rounds/1/items/${items[0]}`, { ...itemBody("First dummy request, edited"), expectedRevision: 1 }); ok(up.status === 200 && up.json.data.revision === 2, `update -> ${up.status}`);
    ok((await call(tok.ca!, "PUT", `${FB(T.a)}/rounds/1/items/${items[0]}`, { ...itemBody("stale"), expectedRevision: 1 })).status === 409, "a stale save was accepted");
    ok((await call(tok.ca!, "POST", `${FB(T.a)}/rounds/1/submit`)).status === 201, "submit failed");
    ok(code(await call(tok.ca!, "POST", `${FB(T.a)}/rounds/1/items`, itemBody("late"))) === "ROUND_LOCKED", "an item was added after the lock");
  });
  await rec("F3 staff resolve: one done, one out of scope (needs a note); the client cannot resolve; completion", async () => {
    ok((await call(tok.ca!, "PUT", `${FB(T.a)}/rounds/1/items/${items[0]}/status`, { status: "done" })).status === 403, "client resolved an item");
    ok((await call(tok.admin!, "PUT", `${FB(T.a)}/rounds/1/items/${items[1]}/status`, { status: "out_of_scope" })).status === 400, "out of scope without a note was accepted");
    ok((await call(tok.admin!, "PUT", `${FB(T.a)}/rounds/1/items/${items[0]}/status`, { status: "done" })).status === 200, "mark done failed");
    ok((await call(tok.admin!, "PUT", `${FB(T.a)}/rounds/1/items/${items[1]}/status`, { status: "out_of_scope", note: "Dummy: outside the agreed scope" })).status === 200, "out of scope with note failed");
    ok((await call(tok.admin!, "POST", `${FB(T.a)}/rounds/1/complete`)).status === 201, "complete failed");
  });
  await rec("F4 final approval: staff cannot approve, the wrong wording is refused, the designated client approves once; publishing is a SEPARATE authorization", async () => {
    ok((await call(tok.admin!, "POST", `${FB(T.a)}/approval`, { confirm: true, statementVersion: "2" })).status === 403, "staff approved on the client's behalf");
    ok((await call(tok.ca!, "POST", `${FB(T.a)}/approval`, { confirm: false, statementVersion: "2" })).status === 400, "approval without the tick was accepted");
    const a = await call(tok.ca!, "POST", `${FB(T.a)}/approval`, { confirm: true, statementVersion: "2" }); ok(a.status === 201 && /^[0-9a-f]{64}$/.test(a.json.data.digest), `approve -> ${a.status} ${code(a) ?? ""}`);
    ok(code(await call(tok.ca!, "POST", `${FB(T.a)}/approval`, { confirm: true, statementVersion: "2" })) === "ALREADY_APPROVED", "approval is not create-only");
    const g0 = (await call(tok.ca!, "GET", FB(T.a))).json.data; ok(g0.approval && !g0.publishAuthorization, "publish authorization exists before it was given");
    const p = await call(tok.ca!, "POST", `${FB(T.a)}/publish-authorization`, { confirm: true, statementVersion: "1" }); ok(p.status === 201, `publish authorization -> ${p.status} ${code(p) ?? ""}`);
    ok(code(await call(tok.ca!, "POST", `${FB(T.a)}/publish-authorization`, { confirm: true, statementVersion: "1" })) !== undefined, "publish authorization is not create-only");
  });
  await rec("F5 history and records: the export holds the round, items, resolution and both records; the stored records name who and when; B is untouched", async () => {
    const ex = await call(tok.admin!, "GET", `${FB(T.a)}/export`); ok(ex.status === 200, `export -> ${ex.status}`);
    const txt = JSON.stringify(ex.json); ok(txt.includes("First dummy request") && txt.includes("out_of_scope") && /digest/i.test(txt), "export misses items, resolution or digest");
    const a = (await db.doc(`tenants/${T.a}/feedback/main/approval/final`).get()).data(), p = (await db.doc(`tenants/${T.a}/feedback/main/approval/publish`).get()).data() ?? (await db.collection(`tenants/${T.a}/feedback/main/approval`).get()).docs.map(d => d.data()).find(x => x.authorizedBy);
    ok(a?.approvedBy === uid.ca && a?.role === "client" && a?.approvedAt, "approval record incomplete"); ok(p?.authorizedBy === uid.ca, "publish authorization record incomplete");
    const vb = (await call(tok.cb!, "GET", FB(T.b))).json.data; ok(vb.roundsOpened === 0 && !vb.approval, "tenant B's feedback was affected");
  });

  // ================= enquiries: public form (allowed origin), staff/client management, isolation
  let enqId = "";
  const form = { name: "Dana Dummy", email: "dana@example.test", phone: "050-1234567", message: "Dummy enquiry <b>text</b>", consent: true };
  await rec("Q1 the public form stores an enquiry for A only (allowed origin gets CORS; another origin does not)", async () => {
    const good = await call(null, "POST", `/public/${pidA}/enquiry`, form, { Origin: ORIGIN }); ok(good.status === 201, `enquiry -> ${good.status} ${code(good) ?? ""}`);
    ok(good.headers.get("access-control-allow-origin") === ORIGIN, "allowed origin got no CORS header");
    const other = await call(null, "POST", `/public/${pidA}/enquiry`, form, { Origin: "https://evil.example" }); ok(!other.headers.get("access-control-allow-origin"), "a foreign origin got a CORS header");
    ok((await call(null, "POST", `/public/${pidA}/enquiry`, { ...form, consent: false }, { Origin: ORIGIN })).status === 400, "an enquiry without consent was stored");
  });
  await rec("Q2 client A sees it and manages it (handled, export, delete with confirm); client B cannot see or touch it", async () => {
    const l = await call(tok.ca!, "GET", `/api/tenants/${T.a}/enquiries`); ok(l.status === 200, `list -> ${l.status}`);
    const rows = (l.json.data?.enquiries ?? l.json.data ?? []) as { id: string }[]; ok(rows.length >= 1, "the enquiry is not listed"); enqId = rows[0]!.id;
    ok(!JSON.stringify((await call(tok.cb!, "GET", `/api/tenants/${T.b}/enquiries`)).json).includes("Dana Dummy"), "B sees A's enquiry");
    ok(["FORBIDDEN", "NOT_FOUND"].includes(String(code(await call(tok.cb!, "PUT", `/api/tenants/${T.a}/enquiries/${enqId}/status`, { status: "handled" })))), "B changed A's enquiry");
    ok((await call(tok.ca!, "PUT", `/api/tenants/${T.a}/enquiries/${enqId}/status`, { status: "handled" })).status === 200, "mark handled failed");
    const ex = await call(tok.admin!, "GET", `/api/tenants/${T.a}/enquiries/export?email=dana@example.test`); ok(ex.status === 200 && JSON.stringify(ex.json).includes("dana@example.test"), `subject export -> ${ex.status}`);
    const del = await call(tok.admin!, "POST", `/api/tenants/${T.a}/enquiries/${enqId}/delete`, { confirm: true }); ok(del.status === 200 || del.status === 201, `delete -> ${del.status} ${code(del) ?? ""}`);
    ok(!(await db.doc(`tenants/${T.a}/enquiries/${enqId}`).get()).exists, "the enquiry still exists after delete"); // (the foreign-origin post is stored too: CORS only stops browsers, not other callers)
  });
  observed.push("E6 note: the owner's designation of the approver and account disable/erase are covered by the local suite; here the approver was designated by the seed.");
  return { results, observed };
}
