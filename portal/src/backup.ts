import { randomUUID } from "node:crypto";
import type { DocumentReference } from "firebase-admin/firestore";
import { ContentError } from "./content.js";
import { db } from "./firebase.js";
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

export async function exportTenant(tenantId: string, store: ObjectStore): Promise<string> {
  const tenant = await db.doc(`tenants/${tenantId}`).get();
  if (!tenant.exists) throw new ContentError(404, "NOT_FOUND", "Tenant not found");
  const id = randomUUID(), media: BackupFile["media"] = [];
  for (const zone of MEDIA_ZONES) for (const path of await store.list(zone, `${tenantId}/`)) {
    const bytes = await store.get(zone, path); if (bytes) media.push({ zone, path, b64: bytes.toString("base64") });
  }
  const file: BackupFile = { id, tenantId, createdAt: new Date().toISOString(), tree: await dump(db.doc(`tenants/${tenantId}`)), media };
  await store.put("backup", `${tenantId}/${id}.json`, Buffer.from(JSON.stringify(file)), "application/json");
  return id;
}

export async function restoreTenant(tenantId: string, backupId: string, store: ObjectStore) {
  if (!ID.test(backupId)) throw new ContentError(400, "INVALID_BACKUP", "Invalid backup id");
  const raw = await store.get("backup", `${tenantId}/${backupId}.json`); // path includes tenantId: another tenant's backup is simply not found
  if (!raw) throw new ContentError(404, "NOT_FOUND", "Backup not found");
  const file = JSON.parse(raw.toString("utf8")) as BackupFile;
  if (file.tenantId !== tenantId || file.tree.id !== tenantId) throw new ContentError(409, "BACKUP_MISMATCH", "Backup does not belong to this tenant");
  const preRestoreBackupId = (await db.doc(`tenants/${tenantId}`).get()).exists ? await exportTenant(tenantId, store) : null;
  await db.recursiveDelete(db.doc(`tenants/${tenantId}`));
  const restoredDocs = await load(db.doc(`tenants/${tenantId}`), file.tree);
  for (const m of file.media) {
    if (!m.path.startsWith(`${tenantId}/`)) throw new ContentError(409, "BACKUP_MISMATCH", "Backup media outside tenant prefix");
    await store.put(m.zone, m.path, Buffer.from(m.b64, "base64"), "application/octet-stream");
  }
  return { restoredDocs, restoredMedia: file.media.length, preRestoreBackupId };
}
