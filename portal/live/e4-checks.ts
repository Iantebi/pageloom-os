import { createHash, randomBytes, randomUUID } from "node:crypto";
import sharp from "sharp";
import type { Auth } from "firebase-admin/auth";
import type { DocumentReference, Firestore } from "firebase-admin/firestore";
import type { RunManifest } from "./manifest.js";
import { type Endpoints, mfaEnrollFinalize, mfaEnrollStart, mfaSignInFinalize, signInPassword } from "./rest.js";
import { BUCKETS, type BucketOf } from "./storage-cleanup.js";
import { TARGET } from "./target.js";
import { base32Decode, totp } from "./totp.js";

/**
 * E4-1: backup and restore on the deployed system, through the public front door only (like a real owner).
 * Admin access (portal-livecheck) seeds DUMMY data, DESTROYS it on purpose between backup and restore, and compares hashes.
 * The backup bucket is write-once for everyone here: portal-livecheck and portal-api can add and read, never delete or overwrite,
 * so backup objects of this run stay until the (unlocked) 14-day retention ends. Nothing in this file tries to delete them.
 */
export const BACKUP_BUCKET = "pageloom-portal-backup-data";
export interface E4Ctx {
  endpoints: Endpoints; manifest: RunManifest; auth: Auth; db: Firestore; log: (l: string) => void;
  admin: BucketOf;            // portal-livecheck
  asApi: BucketOf;            // portal-api, by impersonation: used ONLY to prove what it cannot do
  web: string;
}
export interface Result { name: string; ok: boolean; detail?: string; status?: "not-tested" }

const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));
const ok = (cond: unknown, msg: string) => { if (!cond) throw new Error(msg); };
const password = () => `Aa1-${randomBytes(18).toString("base64url")}`; // never printed or stored
const SCHEMA = { headline: { type: "text", maxLength: 60, required: true, clientEditable: true } };
const sha = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");
const UUID = /^[0-9a-f-]{36}$/;

/** Hash of a whole Firestore subtree (documents, nested collections, missing parents included), independent of read order. */
async function treeHash(ref: DocumentReference): Promise<string> {
  const snap = await ref.get(), parts: string[] = [`${ref.path}=${snap.exists ? JSON.stringify(sortKeys(snap.data())) : "<none>"}`];
  for (const col of (await ref.listCollections()).sort((a, b) => a.id.localeCompare(b.id))) for (const d of (await col.listDocuments()).sort((a, b) => a.id.localeCompare(b.id))) parts.push(await treeHash(d));
  return sha(parts.join("\n"));
}
function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)).map(([k, x]) => [k, sortKeys(x)]));
  return v;
}

export async function runE4Checks(ctx: E4Ctx): Promise<{ results: Result[]; observed: string[] }> {
  const { manifest: m, auth, db, endpoints: ep } = ctx;
  const C = BUCKETS.clean, P = BUCKETS.published;
  const results: Result[] = [], observed: string[] = [];
  const rec = async (name: string, fn: () => Promise<void>) => {
    const t0 = Date.now();
    try { await fn(); results.push({ name, ok: true }); ctx.log(`  PASS  (${Date.now() - t0} ms)  ${name}`); }
    catch (e) { const detail = (e as Error).message.slice(0, 260); results.push({ name, ok: false, detail }); ctx.log(`  FAIL  (${Date.now() - t0} ms)  ${name} :: ${detail}`); }
  };

  // ---- seed (journaled BEFORE it is written): two tenants with nested data and media in two zones; client A, client B, admin on both, owner
  const T = { a: m.tenantFor("a"), b: m.tenantFor("b") }, pw: Record<string, string> = {}, uid: Record<string, string> = {};
  const media = { [T.a]: [] as { bucket: string; key: string }[], [T.b]: [] as { bucket: string; key: string }[] };
  for (const [tag, id] of Object.entries(T)) {
    m.trackTenant(id);
    await db.doc(`tenants/${id}`).set({ name: `Livecheck ${id}`, status: "active", tag });
    await db.doc(`tenants/${id}/sites/main`).set({ schema: SCHEMA, headline: `hello ${tag}` });
    await db.doc(`tenants/${id}/notes/n1`).set({ text: `note one of ${tag}`, n: 1, nested: { list: [1, 2, 3], ok: true } });
    await db.doc(`tenants/${id}/notes/n1/items/i1`).set({ text: `deep item of ${tag}` });
    // media as the real pipeline leaves it: a clean WebP named <uuid>.webp, its published copy, and the published data files
    const asset = randomUUID(), webp = await sharp({ create: { width: 64, height: 48, channels: 3, background: tag === "a" ? "#2255aa" : "#aa5522" } }).webp().toBuffer();
    const objs: [string, string, Buffer, string][] = [
      [C, `${id}/${asset}.webp`, webp, "image/webp"], [P, `${id}/main/v1/${asset}.webp`, webp, "image/webp"],
      [P, `${id}/main/v1.json`, Buffer.from(JSON.stringify({ version: 1, values: { hero: asset } })), "application/json"], [P, `${id}/main/latest.json`, Buffer.from(JSON.stringify({ version: 1, path: "v1.json" })), "application/json"],
    ];
    for (const [bucket, key, body, contentType] of objs) { await ctx.admin(bucket).file(key).save(body, { contentType, resumable: false }); media[id]!.push({ bucket, key }); }
  }
  const members = { ca: { role: "client", tenantIds: [T.a] }, cb: { role: "client", tenantIds: [T.b] }, admin: { role: "admin", tenantIds: [T.a, T.b] }, owner: { role: "owner", tenantIds: [] } } as const;
  for (const [tag, member] of Object.entries(members)) {
    const email = m.emailFor(tag); pw[tag] = password(); m.expectEmail(email);
    const u = await auth.createUser({ email, password: pw[tag], emailVerified: true }); m.trackUser(u.uid, email); uid[tag] = u.uid;
    await db.doc(`members/${u.uid}`).set(member);
  }
  const call = async (token: string | null, method: string, path: string, body?: unknown) => {
    const r = await fetch(ctx.web + path, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { "content-type": "application/json" } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
    let json: any = null; try { json = JSON.parse(await r.text()); } catch { /* not json */ }
    return { status: r.status, json };
  };
  // Restored images are processed again by the scan step (re-encoded), so their BYTES may differ from the originals. What must match:
  // names, size in pixels, that a published image equals its clean copy, and every other object byte for byte.
  const mediaHash = async (tenant: string) => {
    const out: string[] = [], cleanBytes = new Map<string, Buffer>();
    const [cleanFiles] = await ctx.admin(C).getFiles({ prefix: `${tenant}/`, autoPaginate: true });
    for (const f of cleanFiles.sort((a, b) => a.name.localeCompare(b.name))) { const b = (await f.download())[0], meta = await sharp(b).metadata(); cleanBytes.set(f.name.split("/").pop()!, b); out.push(`${C}/${f.name}=${meta.format} ${meta.width}x${meta.height}`); }
    const [pubFiles] = await ctx.admin(P).getFiles({ prefix: `${tenant}/`, autoPaginate: true });
    for (const f of pubFiles.sort((a, b) => a.name.localeCompare(b.name))) { const b = (await f.download())[0]; out.push(`${P}/${f.name}=${f.name.endsWith(".webp") ? (cleanBytes.get(f.name.split("/").pop()!)?.equals(b) ? "copy-of-clean" : "NOT-A-COPY") : sha(b)}`); }
    return sha(out.join("\n"));
  };
  const snap = async (tenant: string) => ({ tree: await treeHash(db.doc(`tenants/${tenant}`)), media: await mediaHash(tenant) });
  const BP = TARGET.backupPrefix; // this project's part of the shared backup bucket ("" for the pilot, "prod/" for production)
  const readBackup = async (key: string) => { const [b] = await ctx.admin(BACKUP_BUCKET).file(BP + key).download(); return b; };
  const backupCount = async (prefix: string) => (await ctx.admin(BACKUP_BUCKET).getFiles({ prefix: BP + prefix, autoPaginate: true }))[0].length;
  const destroyTenant = async (id: string) => { await db.recursiveDelete(db.doc(`tenants/${id}`)); for (const x of media[id]!) await ctx.admin(x.bucket).file(x.key).delete({ ignoreNotFound: true }); };

  // ---- MFA for the two staff accounts (as in E3), so the owner/admin tokens carry the second factor
  const staff: Record<string, string> = {};
  const mfaLogin = async (tag: string) => {
    const r = await signInPassword(ep, m.emailFor(tag), pw[tag]!); ok(r.idToken, `${tag}: sign-in failed`);
    const s = await mfaEnrollStart(ep, r.idToken!); ok(s.status === 200 && s.secret && s.sessionInfo, `${tag}: enroll start`);
    const at = (off: number) => totp(base32Decode(s.secret!), Date.now() + off, { digits: s.digits, periodSec: s.periodSec, algo: s.algo });
    ok((await mfaEnrollFinalize(ep, r.idToken!, s.sessionInfo!, at(0))).status === 200, `${tag}: enroll finalize`);
    for (let i = 0; i < 2; i++) {
      const p = await signInPassword(ep, m.emailFor(tag), pw[tag]!); ok(!p.idToken && p.mfaPendingCredential && p.mfaEnrollmentId, `${tag}: password-only sign-in returned a token`);
      const g = await mfaSignInFinalize(ep, p.mfaPendingCredential!, p.mfaEnrollmentId!, i === 0 ? at(s.periodSec * 1000) : at(0));
      if (g.status === 200 && g.idToken) return g.idToken;
      await sleep(s.periodSec * 1000 - (Date.now() % (s.periodSec * 1000)) + 1500);
    }
    throw new Error(`${tag}: could not complete the second factor`);
  };
  await rec("S1 seed: two dummy tenants with nested data and media in clean + published; owner and admin hold the second factor", async () => {
    staff.owner = await mfaLogin("owner"); staff.admin = await mfaLogin("admin");
    staff.ca = (await signInPassword(ep, m.emailFor("ca"), pw.ca!)).idToken!; ok(staff.ca, "client A sign-in");
    ok((await call(staff.owner!, "GET", `/api/tenants/${T.a}/sites/main/content`)).status === 200, "owner cannot read tenant A through the API");
  });

  const before = { a: await snap(T.a), b: await snap(T.b) }; let backupA = "";
  await rec("B1 owner backs up tenant A (201); the object exists in the BACKUP bucket under A's prefix, holds A's data and media, and nothing of B", async () => {
    const r = await call(staff.owner!, "POST", `/api/tenants/${T.a}/backup`); ok(r.status === 201 && UUID.test(r.json?.data?.backupId ?? ""), `backup -> ${r.status} ${JSON.stringify(r.json?.error ?? "")}`);
    backupA = r.json.data.backupId; const raw = await readBackup(`${T.a}/${backupA}.json`), f = JSON.parse(raw.toString());
    ok(f.tenantId === T.a && f.media.length === 4 && f.tree.subs?.notes?.length === 1, "backup content is not what was seeded");
    ok(!raw.toString().includes(T.b), "the backup of A mentions tenant B"); observed.push(`B1 backup ${backupA} is ${raw.length} bytes`);
  });
  await rec("B2 clients and admins are refused for every backup/restore route (403); no backup object was created", async () => {
    const n0 = await backupCount(`${T.a}/`), a0 = await backupCount("_accounts/"); let denied = 0;
    for (const [who, tok] of [["client A", staff.ca], ["admin", staff.admin]] as const) for (const [path, body] of [[`/api/tenants/${T.a}/backup`, undefined], [`/api/tenants/${T.a}/restore-backup`, { backupId: backupA, confirm: `RESTORE ${T.a}` }], ["/api/accounts/backup", undefined], ["/api/accounts/restore", { backupId: backupA, confirm: "RESTORE ACCOUNTS" }]] as const) {
      const r = await call(tok!, "POST", path, body); ok(r.status === 403, `${who} ${path} -> ${r.status}`); denied++;
    }
    ok((await call(null, "POST", `/api/tenants/${T.a}/backup`)).status === 401, "anonymous backup not 401");
    ok((await backupCount(`${T.a}/`)) === n0 && (await backupCount("_accounts/")) === a0, "a refused call still wrote a backup object"); observed.push(`B2 ${denied} refusals`);
    ok(JSON.stringify(await snap(T.a)) === JSON.stringify(before.a), "tenant A changed during refused calls");
  });
  await rec("B3 destroy A's data and media, then restore: wrong phrase refused (400, nothing restored); right phrase restores EXACTLY (hashes equal); tenant B untouched", async () => {
    await destroyTenant(T.a); ok((await db.doc(`tenants/${T.a}`).get()).exists === false && (await ctx.admin(C).getFiles({ prefix: `${T.a}/` }))[0].length === 0, "destroy did not remove everything");
    const bad = await call(staff.owner!, "POST", `/api/tenants/${T.a}/restore-backup`, { backupId: backupA, confirm: "restore" }); ok(bad.status === 400, `wrong phrase -> ${bad.status}`);
    ok((await db.doc(`tenants/${T.a}`).get()).exists === false, "the wrong phrase restored something");
    const r = await call(staff.owner!, "POST", `/api/tenants/${T.a}/restore-backup`, { backupId: backupA, confirm: `RESTORE ${T.a}` }); ok(r.status === 200, `restore -> ${r.status} ${JSON.stringify(r.json?.error ?? "")}`);
    observed.push(`B3 restore result: ${JSON.stringify(r.json.data)}`);
    ok(r.json.data.restoredMedia === 4 && r.json.data.mediaReprocessed === 1 && r.json.data.publishedImagesWritten === 1 && r.json.data.restoredDocs >= 4 && r.json.data.preRestoreBackupId === null, "unexpected restore result");
    ok((await ctx.admin(BUCKETS.quarantine).getFiles({ prefix: `${T.a}/` }))[0].length === 0, "the restore left a file in quarantine");
    const after = await snap(T.a); ok(after.tree === before.a.tree, "Firestore subtree differs after restore"); ok(after.media === before.a.media, "media bytes differ after restore");
    const b = await snap(T.b); ok(b.tree === before.b.tree && b.media === before.b.media, "tenant B changed");
  });
  await rec("B4 restore over an EXISTING tenant: takes a pre-restore backup first (which holds the later change), then rolls back to the chosen backup", async () => {
    await db.doc(`tenants/${T.a}/notes/n2`).set({ text: "added after the backup" }); await db.doc(`tenants/${T.a}/sites/main`).update({ headline: "changed after the backup" });
    const r = await call(staff.owner!, "POST", `/api/tenants/${T.a}/restore-backup`, { backupId: backupA, confirm: `RESTORE ${T.a}` }); ok(r.status === 200, `restore -> ${r.status}`);
    ok(r.json.data.mediaReprocessed === 0 && r.json.data.mediaAlreadyPresent === 1, `media that already exists must be left alone: ${JSON.stringify(r.json.data)}`);
    const pre = r.json?.data?.preRestoreBackupId as string; ok(UUID.test(pre ?? ""), "no pre-restore backup id");
    const raw = (await readBackup(`${T.a}/${pre}.json`)).toString(); ok(raw.includes("added after the backup") && raw.includes("changed after the backup"), "the pre-restore backup lacks the later change");
    ok(JSON.stringify(await snap(T.a)) === JSON.stringify(before.a), "tenant A is not back at the backed-up state");
  });
  await rec("B5 cross-tenant: A's backup cannot be restored into B (404, nothing changes); bad ids are refused (400)", async () => {
    const x = await call(staff.owner!, "POST", `/api/tenants/${T.b}/restore-backup`, { backupId: backupA, confirm: `RESTORE ${T.b}` }); ok(x.status === 404, `A's backup into B -> ${x.status}`);
    for (const id of ["../x", `../${T.a}/${backupA}`, "a".repeat(40), ""]) { const r = await call(staff.owner!, "POST", `/api/tenants/${T.b}/restore-backup`, { backupId: id, confirm: `RESTORE ${T.b}` }); ok(r.status === 400 || r.status === 404, `bad id "${id.slice(0, 12)}" -> ${r.status}`); }
    const extra = await call(staff.owner!, "POST", `/api/tenants/${T.b}/restore-backup`, { backupId: backupA, confirm: `RESTORE ${T.b}`, tenantId: T.a }); ok(extra.status === 400, `extra field -> ${extra.status}`);
    const b = await snap(T.b); ok(b.tree === before.b.tree && b.media === before.b.media, "tenant B changed");
  });

  // ================= accounts: who can sign in and what they may do
  const cbMember = members.cb; let accountsBackup = "";
  await rec("C1 accounts backup (201): contains identities and memberships, and NO password hash, salt or second-factor secret", async () => {
    const r = await call(staff.owner!, "POST", "/api/accounts/backup"); ok(r.status === 201 && UUID.test(r.json?.data?.backupId ?? ""), `-> ${r.status} ${JSON.stringify(r.json?.error ?? "")}`);
    accountsBackup = r.json.data.backupId; const raw = (await readBackup(`_accounts/${accountsBackup}.json`)).toString(), f = JSON.parse(raw);
    ok(f.users.some((u: { uid: string }) => u.uid === uid.ca) && f.members.some((x: { uid: string }) => x.uid === uid.owner), "the dummy accounts are missing from the backup");
    ok(!/passwordHash|passwordSalt|salt|mfaInfo|totpInfo|sharedSecretKey|refreshToken/i.test(raw), "the backup contains credential material"); observed.push(`C1 accounts backup holds ${f.users.length} identities and ${f.members.length} memberships`);
  });
  await rec("C2 delete a dummy user + its membership and reduce another membership, then restore: the missing ones come back (same uid, no password), nothing existing is overwritten", async () => {
    await auth.deleteUser(uid.ca!); await db.doc(`members/${uid.ca}`).delete(); await db.doc(`members/${uid.cb}`).update({ tenantIds: [] });
    const bad = await call(staff.owner!, "POST", "/api/accounts/restore", { backupId: accountsBackup, confirm: "go" }); ok(bad.status === 400, `wrong phrase -> ${bad.status}`);
    ok(!(await auth.getUser(uid.ca!).then(() => true, () => false)), "the wrong phrase restored a user");
    const r = await call(staff.owner!, "POST", "/api/accounts/restore", { backupId: accountsBackup, confirm: "RESTORE ACCOUNTS" }); ok(r.status === 200, `restore -> ${r.status} ${JSON.stringify(r.json?.error ?? "")}`);
    observed.push(`C2 accounts restore: created users ${r.json.data.createdUsers}, skipped ${r.json.data.skippedUsers}, created memberships ${r.json.data.createdMembers}, skipped ${r.json.data.skippedMembers}`);
    ok(r.json.data.createdUsers >= 1 && r.json.data.createdMembers >= 1 && r.json.data.skippedUsers >= 3, "unexpected counts");
    const u = await auth.getUser(uid.ca!); ok(u.email === m.emailFor("ca"), "restored user has another email"); ok((await db.doc(`members/${uid.ca}`).get()).data()?.role === "client", "membership not restored");
    ok(JSON.stringify((await db.doc(`members/${uid.cb}`).get()).data()?.tenantIds) === "[]", "an EXISTING membership was overwritten (reduced rights were re-granted)"); void cbMember;
    const s = await signInPassword(ep, m.emailFor("ca"), pw.ca!); ok(!s.idToken, "the restored user can sign in with the old password: credentials leaked into the backup");
    ok((await auth.getUser(uid.owner!)).multiFactor?.enrolledFactors.length === 1, "an existing user's second factor was changed");
  });

  // ================= what the API's own identity can and cannot do to the backup bucket
  await rec("D1 portal-api (impersonated) can add and read backups but can NOT delete, overwrite, change bucket settings or the bucket's IAM; portal-livecheck cannot delete either", async () => {
    const key = `${T.a}/${backupA}.json`, was = sha(await readBackup(key)), denied = (e: unknown) => [401, 403].includes((e as { code?: number }).code ?? 0);
    const api = ctx.asApi(BACKUP_BUCKET);
    ok(sha((await api.file(BP + key).download())[0]) === was, "portal-api cannot read its own backup"); ok((await api.getFiles({ prefix: BP + `${T.a}/` }))[0].length >= 1, "portal-api cannot list");
    const probe = `${T.a}/probe-${m.prefix}.json`; await api.file(BP + probe).save(Buffer.from("{}"), { contentType: "application/json", resumable: false }); // adding IS allowed (that is what a backup does)
    observed.push("D1 portal-api creates a new object in the backup bucket -> allowed");
    const attempts: [string, () => Promise<unknown>][] = [
      ["delete a backup object", () => api.file(BP + key).delete()],
      ...(BP ? [["write an object OUTSIDE its own prefix (prod must stay inside prod/)", () => api.file(`outside-${m.prefix}.json`).save(Buffer.from("{}"), { resumable: false })] as [string, () => Promise<unknown>]] : []),
      ["overwrite an existing object (a probe, not a real backup)", () => api.file(BP + probe).save(Buffer.from("tampered"), { resumable: false })],
      ["turn versioning off", () => api.setMetadata({ versioning: { enabled: false } })],
      ["remove the retention period", () => api.setMetadata({ retentionPolicy: null })],
      ["read the bucket IAM policy", () => api.iam.getPolicy()],
      ["add itself as storage admin", () => api.iam.setPolicy({ bindings: [{ role: "roles/storage.admin", members: [`serviceAccount:${TARGET.apiSa}`] }] })],
    ];
    for (const [what, fn] of attempts) { let status = "SUCCEEDED"; try { await fn(); } catch (e) { status = denied(e) ? "denied" : `error ${(e as { code?: number }).code ?? (e as Error).message.slice(0, 60)}`; } observed.push(`D1 portal-api tries to ${what} -> ${status}`); ok(status === "denied", `portal-api could ${what} (${status})`); }
    let live = "SUCCEEDED"; try { await ctx.admin(BACKUP_BUCKET).file(BP + key).delete(); } catch (e) { live = denied(e) ? "denied" : `error ${(e as { code?: number }).code ?? "?"}`; } observed.push(`D1 portal-livecheck tries to delete a backup object -> ${live}`); ok(live === "denied", `portal-livecheck could delete (${live})`);
    ok(sha(await readBackup(key)) === was, "the backup object changed");
  });
  return { results, observed };
}
