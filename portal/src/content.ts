import { z } from "zod";
import { db } from "./firebase.js";
import type { ObjectStore } from "./storage.js";
import type { Schema } from "./types.js";

export class ContentError extends Error {
  constructor(readonly status: 400 | 403 | 404 | 409 | 413 | 502 | 503, readonly code: string, message: string) { super(message); }
}

const siteRef = (tenantId: string, siteId: string) => db.doc(`tenants/${tenantId}/sites/${siteId}`);

/** Plain text only: no HTML, no control chars. The site renders values as text (textContent). */
function validateValue(fieldId: string, type: "text" | "link", maxLength: number, value: unknown): string {
  if (typeof value !== "string") throw new ContentError(400, "INVALID_VALUE", `${fieldId}: must be a string`);
  const v = value.normalize("NFC").trim();
  if (v.length > maxLength) throw new ContentError(400, "TOO_LONG", `${fieldId}: exceeds ${maxLength}`);
  if (/[<>]/.test(v) || /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(v)) throw new ContentError(400, "FORBIDDEN_CHARACTERS", `${fieldId}: markup/control characters not allowed`);
  if (type === "link" && v !== "") {
    let u: URL;
    try { u = new URL(v); } catch { throw new ContentError(400, "INVALID_LINK", `${fieldId}: invalid URL`); }
    if (!["https:", "mailto:", "tel:"].includes(u.protocol)) throw new ContentError(400, "INVALID_LINK", `${fieldId}: scheme not allowed`);
  }
  return v;
}

/** An image field holds an asset id from THIS tenant whose status is "clean" - nothing else can be referenced. */
async function validateImage(tenantId: string, fieldId: string, value: unknown): Promise<string> {
  if (typeof value !== "string") throw new ContentError(400, "INVALID_VALUE", `${fieldId}: must be an asset id`);
  if (value === "") return "";
  if (!/^[0-9a-f-]{36}$/.test(value)) throw new ContentError(400, "INVALID_ASSET", `${fieldId}: invalid asset`);
  const a = await db.doc(`tenants/${tenantId}/assets/${value}`).get();
  if (!a.exists || a.data()!.status !== "clean") throw new ContentError(400, "INVALID_ASSET", `${fieldId}: asset is not available`);
  return value;
}

const saveInput = z.object({ expectedVersion: z.number().int().min(0), values: z.record(z.string().min(1).max(64), z.unknown()) }).strict();

async function loadSite(tenantId: string, siteId: string) {
  const snap = await siteRef(tenantId, siteId).get();
  if (!snap.exists) throw new ContentError(404, "NOT_FOUND", "Site not found");
  return snap.data() as { schema: Schema };
}

export async function getContent(tenantId: string, siteId: string) {
  const { schema } = await loadSite(tenantId, siteId);
  const [draft, current] = await Promise.all([siteRef(tenantId, siteId).collection("content").doc("draft").get(), siteRef(tenantId, siteId).collection("content").doc("current").get()]);
  return { schema, draft: draft.data() ?? { version: 0, values: {} }, published: current.data() ?? null };
}

/** Saves a draft. Clients may only touch `clientEditable` fields; unknown fields are rejected. */
export async function saveDraft(tenantId: string, siteId: string, actor: { uid: string; role: string }, body: unknown) {
  const input = saveInput.parse(body);
  const { schema } = await loadSite(tenantId, siteId);
  const clean: Record<string, string> = {};
  for (const [fieldId, raw] of Object.entries(input.values)) {
    const def = schema[fieldId];
    if (!def) throw new ContentError(400, "UNKNOWN_FIELD", `${fieldId}: not part of this site's schema`);
    if (actor.role === "client" && !def.clientEditable) throw new ContentError(403, "PROTECTED_FIELD", `${fieldId}: protected`);
    clean[fieldId] = def.type === "image" ? await validateImage(tenantId, fieldId, raw) : validateValue(fieldId, def.type, def.maxLength, raw);
  }
  const ref = siteRef(tenantId, siteId).collection("content").doc("draft");
  return db.runTransaction(async tx => {
    const cur = await tx.get(ref);
    const version = (cur.data()?.version as number | undefined) ?? 0;
    if (version !== input.expectedVersion) throw new ContentError(409, "VERSION_CONFLICT", "Draft changed since you loaded it");
    const values = { ...(cur.data()?.values ?? {}), ...clean };
    tx.set(ref, { version: version + 1, values, updatedBy: actor.uid, updatedAt: new Date().toISOString() });
    return { version: version + 1 };
  });
}

/**
 * Two-phase commit of a new immutable version. The live site keeps serving the previous good version
 * until EVERYTHING for the new one exists:
 *   1) stage   - reserve version n (counter) and write versions/n with status "staged"
 *   2) artifacts - write v{n}.json + a private copy of every referenced image into the PUBLISHED zone
 *   3) go live - move `current` (and mark versions/n "live")
 *   4) pointer - write latest.json last (what static sites read)
 * A failure in 2 leaves `current` and latest.json untouched and the staged version marked "failed".
 */
async function commitVersion(tenantId: string, siteId: string, store: ObjectStore, actor: { uid: string }, values: Record<string, string>, schema: Schema, extra: Record<string, unknown> = {}, replaceDraft = false) {
  const base = siteRef(tenantId, siteId), counterRef = base.collection("content").doc("counter"), now = new Date().toISOString();
  const n = await db.runTransaction(async tx => {
    const c = await tx.get(counterRef), next = ((c.data()?.n as number | undefined) ?? 0) + 1;
    tx.set(counterRef, { n: next });
    tx.create(base.collection("versions").doc(String(next)), { version: next, values, status: "staged", publishedBy: actor.uid, publishedAt: now, ...extra });
    return next;
  });
  const versionRef = base.collection("versions").doc(String(n));
  try {
    const out: Record<string, unknown> = {};
    for (const [id, v] of Object.entries(values)) {
      if (schema[id]?.type === "image" && v) {
        const bytes = await store.get("clean", `${tenantId}/${v}.webp`);
        if (!bytes) throw new ContentError(409, "ASSET_MISSING", `${id}: image file is missing`);
        const meta = (await db.doc(`tenants/${tenantId}/assets/${v}`).get()).data();
        await store.put("published", `${tenantId}/${siteId}/v${n}/${v}.webp`, bytes, "image/webp");
        out[id] = { path: `v${n}/${v}.webp`, width: meta?.width ?? null, height: meta?.height ?? null };
      } else if (schema[id]) out[id] = v;
    }
    const types = Object.fromEntries(Object.entries(schema).map(([k, d]) => [k, d.type])); // field order + kind, so a static site can render without any portal code
    await store.put("published", `${tenantId}/${siteId}/v${n}.json`, Buffer.from(JSON.stringify({ version: n, publishedAt: now, types, values: out })), "application/json");
  } catch (e) {
    await versionRef.update({ status: "failed" });
    throw e instanceof ContentError ? e : new ContentError(502, "PUBLISH_FAILED", "Publishing failed; the live site is unchanged");
  }
  const draftRef = base.collection("content").doc("draft"), currentRef = base.collection("content").doc("current");
  await db.runTransaction(async tx => {
    const draft = replaceDraft ? await tx.get(draftRef) : null;
    const snapshot = { version: n, values, publishedBy: actor.uid, publishedAt: now, ...extra };
    tx.update(versionRef, { status: "live" });
    tx.set(currentRef, snapshot);
    if (draft) tx.set(draftRef, { version: ((draft.data()?.version as number | undefined) ?? 0) + 1, values, updatedBy: actor.uid, updatedAt: now });
  });
  try { await store.put("published", `${tenantId}/${siteId}/latest.json`, Buffer.from(JSON.stringify({ version: n, path: `v${n}.json` })), "application/json"); }
  catch { throw new ContentError(502, "POINTER_FAILED", `Version ${n} is live but the public pointer was not updated; publish again`); }
  return { version: n };
}

/** Publish = freeze the draft as an immutable numbered snapshot, keep the previous one, move `current`. */
export async function publish(tenantId: string, siteId: string, actor: { uid: string }, store: ObjectStore) {
  const { schema } = await loadSite(tenantId, siteId);
  const draft = await siteRef(tenantId, siteId).collection("content").doc("draft").get();
  const values = (draft.data()?.values ?? {}) as Record<string, string>;
  for (const [id, def] of Object.entries(schema)) if (def.required && !values[id]) throw new ContentError(400, "MISSING_REQUIRED", `${id}: required`);
  for (const [id, def] of Object.entries(schema)) if (def.type === "image" && values[id]) await validateImage(tenantId, id, values[id]);
  return commitVersion(tenantId, siteId, store, actor, values, schema);
}

/** Restore = re-publish an older live snapshot's values as a NEW version (history is never rewritten). */
export async function restore(tenantId: string, siteId: string, actor: { uid: string }, version: number, store: ObjectStore) {
  const { schema } = await loadSite(tenantId, siteId);
  const old = await siteRef(tenantId, siteId).collection("versions").doc(String(version)).get();
  if (!old.exists || old.data()!.status !== "live") throw new ContentError(404, "NOT_FOUND", "Version not found");
  const values = old.data()!.values as Record<string, string>;
  // Restoring brings the version's images back too: revive any that were soft-deleted since (bytes are kept).
  for (const [id, def] of Object.entries(schema)) if (def.type === "image" && values[id]) {
    const ref = db.doc(`tenants/${tenantId}/assets/${values[id]}`), a = await ref.get();
    if (a.exists && a.data()!.status === "deleted") await ref.update({ status: "clean", revivedAt: new Date().toISOString() });
  }
  return commitVersion(tenantId, siteId, store, actor, values, schema, { restoredFrom: version }, true);
}

export async function listVersions(tenantId: string, siteId: string) {
  await loadSite(tenantId, siteId);
  const snap = await siteRef(tenantId, siteId).collection("versions").orderBy("version", "desc").limit(100).get();
  return snap.docs.filter(d => d.data().status === "live").slice(0, 50).map(d => ({ version: d.data().version, publishedAt: d.data().publishedAt }));
}
