import { randomUUID } from "node:crypto";
import type { DocumentReference } from "firebase-admin/firestore";
import { ContentError } from "./content.js";
import { db } from "./firebase.js";
import type { Processor } from "./processing.js";
import type { ObjectStore, Zone } from "./storage.js";

/**
 * Per-tenant backup/restore. Prototype of the production procedure ("restore the daily export into a
 * temporary DB, then copy ONE tenant back"): same selectivity guarantees, proven locally.
 *  - Scope is strictly the subtree tenants/{tenantId}/** plus that tenant's media prefix.
 *  - A backup can only be restored into the tenant it came from (path + embedded tenantId checks).
 *  - Restore first takes a pre-restore backup, so the restore itself is undoable.
 *  - Members, audit log, rate limits and every OTHER tenant are never read or written by a restore.
 */
interface Node { id: string; exists: boolean; data: Record<string, unknown>; subs: Record<string, Node[]> }
interface BackupFile { id: string; tenantId: string; createdAt: string; tree: Node; media: { zone: Zone; path: string; b64: string }[] }
const MEDIA_ZONES: Zone[] = ["clean", "published"]; // quarantine is never backed up or restored
const ID = /^[0-9a-f-]{36}$/;
const TENANT_ID = /^[A-Za-z0-9][A-Za-z0-9-]*$/;

async function dump(ref: DocumentReference): Promise<Node> {
  const snap = await ref.get(), subs: Record<string, Node[]> = {};
  for (const col of await ref.listCollections()) subs[col.id] = await Promise.all((await col.listDocuments()).map(dump));
  return { id: ref.id, exists: snap.exists, data: (snap.data() ?? {}) as Record<string, unknown>, subs };
}
async function load(ref: DocumentReference, node: Node): Promise<number> {
  let n = 0;
  if (node.exists) { await ref.set(node.data); n++; }
  for (const [col, docs] of Object.entries(node.subs)) for (const d of docs) n += await load(ref.collection(col).doc(d.id), d);
  return n;
}

async function exportTenantFile(tenantId: string, store: ObjectStore): Promise<BackupFile> {
  const tenant = await db.doc(`tenants/${tenantId}`).get();
  if (!tenant.exists) throw new ContentError(404, "NOT_FOUND", "Tenant not found");
  const id = randomUUID(), media: BackupFile["media"] = [];
  for (const zone of MEDIA_ZONES) for (const path of await store.list(zone, `${tenantId}/`)) {
    const bytes = await store.get(zone, path); if (bytes) media.push({ zone, path, b64: bytes.toString("base64") });
  }
  const file: BackupFile = { id, tenantId, createdAt: new Date().toISOString(), tree: await dump(db.doc(`tenants/${tenantId}`)), media };
  await store.put("backup", `${tenantId}/${id}.json`, Buffer.from(JSON.stringify(file)), "application/json");
  return file;
}
export async function exportTenant(tenantId: string, store: ObjectStore): Promise<string> { return (await exportTenantFile(tenantId, store)).id; }

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const CLEAN_PATH = (t: string) => new RegExp(`^${t}/(${UUID})\\.webp$`);
const PUBLISHED_IMAGE = (t: string) => new RegExp(`^${t}/[A-Za-z0-9._-]+/v[0-9]+/(${UUID})\\.webp$`);
const PUBLISHED_JSON = (t: string) => new RegExp(`^${t}/[A-Za-z0-9._-]+/(?:v[0-9]+|latest)\\.json$`);
const invalid = (why: string) => new ContentError(409, "BACKUP_INVALID", `Backup is not restorable: ${why}`);

/**
 * Restore ONE tenant from a backup. Order matters (nothing destructive happens until everything it needs is ready):
 *   1. validate the whole backup (tenant, paths, media names) - no write at all;
 *   2. pre-restore backup of the current state (when the tenant exists), so the restore is undoable;
 *   3. media that is missing is brought back THROUGH the normal upload path: written to QUARANTINE and handed to the same
 *      scan + re-encode step as every upload (`processor`); only that step ever writes to the clean zone. Media that already
 *      exists is left alone (clean objects are never overwritten). Published images are copied from the clean copy, never
 *      taken from the backup; published JSON (version files, latest.json) is data and comes from the backup;
 *   4. only then Firestore: delete the tenant subtree and load the backup's documents.
 * A failure in 1-3 leaves the existing tenant (Firestore and every object that was there) exactly as it was.
 */
export async function restoreTenant(tenantId: string, backupId: string, store: ObjectStore, processor: Processor) {
  if (!TENANT_ID.test(tenantId)) throw new ContentError(404, "NOT_FOUND", "Tenant not found"); // reserved ids ("_accounts") are never a tenant
  if (!ID.test(backupId)) throw new ContentError(400, "INVALID_BACKUP", "Invalid backup id");
  const raw = await store.get("backup", `${tenantId}/${backupId}.json`); // path includes tenantId: another tenant's backup is simply not found
  if (!raw) throw new ContentError(404, "NOT_FOUND", "Backup not found");
  const file = JSON.parse(raw.toString("utf8")) as BackupFile;
  if (file.tenantId !== tenantId || file.tree?.id !== tenantId) throw new ContentError(409, "BACKUP_MISMATCH", "Backup does not belong to this tenant");
  // 1. validate everything before the first write
  const cleanRe = CLEAN_PATH(tenantId), pubImgRe = PUBLISHED_IMAGE(tenantId), pubJsonRe = PUBLISHED_JSON(tenantId);
  const clean: { assetId: string; bytes: Buffer }[] = [], pubImages: { path: string; assetId: string }[] = [], pubJson: { path: string; bytes: Buffer }[] = [];
  for (const m of file.media ?? []) {
    if (typeof m?.path !== "string" || typeof m.b64 !== "string") throw invalid("malformed media entry");
    if (!m.path.startsWith(`${tenantId}/`)) throw new ContentError(409, "BACKUP_MISMATCH", "Backup media outside tenant prefix");
    const bytes = Buffer.from(m.b64, "base64");
    if (m.zone === "clean") { const a = cleanRe.exec(m.path)?.[1]; if (!a) throw invalid("unexpected clean object name"); clean.push({ assetId: a, bytes }); }
    else if (m.zone === "published") {
      const img = pubImgRe.exec(m.path)?.[1];
      if (img) pubImages.push({ path: m.path, assetId: img });
      else if (pubJsonRe.test(m.path)) { try { JSON.parse(bytes.toString("utf8")); } catch { throw invalid("published JSON is not valid"); } pubJson.push({ path: m.path, bytes }); }
      else throw invalid("unexpected published object name");
    } else throw invalid("unexpected media zone");
  }
  // 2. undo point
  const before = (await db.doc(`tenants/${tenantId}`).get()).exists ? await exportTenantFile(tenantId, store) : null; // also the in-memory state to roll back to
  const preRestoreBackupId = before?.id ?? null;
  // 3. media, through quarantine + the scan service
  let reprocessed = 0, alreadyPresent = 0;
  const cleanOutcome = new Map<string, { width: number; height: number; outBytes: number }>();
  for (const c of clean) {
    if (await store.head("clean", `${tenantId}/${c.assetId}.webp`)) { alreadyPresent++; continue; }
    try { await store.put("quarantine", `${tenantId}/${c.assetId}`, c.bytes, "application/octet-stream"); }
    catch { /* an earlier attempt may have left the object: the processor below decides (upload_missing if there is nothing) */ }
    const r = await processor({ tenantId, assetId: c.assetId, limit: c.bytes.length, checkHead: true });
    if (r.outcome === "rejected") throw new ContentError(409, "RESTORE_MEDIA_REJECTED", `A backed-up image was rejected by the scan (${r.reason}); nothing was changed`);
    if (r.outcome !== "clean") throw new ContentError(502, "RESTORE_MEDIA_UNAVAILABLE", "Images could not be processed right now; nothing was changed, try again");
    cleanOutcome.set(c.assetId, { width: r.width, height: r.height, outBytes: r.outBytes }); reprocessed++;
  }
  let publishedWritten = 0;
  for (const p of pubImages) {
    if (await store.head("published", p.path)) continue;
    const src = await store.get("clean", `${tenantId}/${p.assetId}.webp`);
    if (!src) throw invalid("a published image has no clean copy"); // nothing from the backup reaches the public zone unscanned
    await store.put("published", p.path, src, "image/webp"); publishedWritten++;
  }
  // 4. Immutable version files first (extra files are harmless: nothing points at them yet), then Firestore (the only destructive
  //    step), then latest.json LAST - it is the pointer the public site follows, so the site always shows a complete version.
  const isLatest = (p: string) => p.endsWith("/latest.json");
  let restoredDocs = 0;
  const ref = db.doc(`tenants/${tenantId}`);
  try {
    for (const j of pubJson.filter(j => !isLatest(j.path))) await store.put("published", j.path, j.bytes, "application/json");
  } catch { throw new ContentError(502, "RESTORE_WRITE_FAILED", "Published data could not be written; nothing was changed, try again"); }
  try {
    await db.recursiveDelete(ref);
    restoredDocs = await load(ref, file.tree);
    for (const [assetId, o] of cleanOutcome) { const a = db.doc(`tenants/${tenantId}/assets/${assetId}`); if ((await a.get()).exists) await a.update(o); }
    for (const j of pubJson.filter(j => isLatest(j.path))) await store.put("published", j.path, j.bytes, "application/json");
  } catch {
    // Put the tenant back exactly as it was (an unchanged latest.json still points at a complete version). If even that fails,
    // the backup is intact and media is in place, so the same restore can simply be run again; the undo point is named.
    try { await db.recursiveDelete(ref); if (before) await load(ref, before.tree); }
    catch { throw new ContentError(502, "RESTORE_INCOMPLETE", `Restore did not finish and the previous state could not be put back; run the same restore again (undo point ${preRestoreBackupId ?? "none"})`); }
    throw new ContentError(502, "RESTORE_WRITE_FAILED", "Restore could not be completed; the previous state was put back, try again");
  }
  return { restoredDocs, restoredMedia: clean.length + pubImages.length + pubJson.length, mediaReprocessed: reprocessed, mediaAlreadyPresent: alreadyPresent, publishedImagesWritten: publishedWritten, preRestoreBackupId };
}
