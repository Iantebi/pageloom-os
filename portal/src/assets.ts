import { randomUUID } from "node:crypto";
import express, { type Express, type RequestHandler } from "express";
import { z } from "zod";
import { db } from "./firebase.js";
import { ContentError } from "./content.js";
import { Binary, guarded, type Req } from "./http.js";
import { LIMITS, processImage } from "./media.js";
import { ObjectTooLargeError, type ObjectStore, type Scanner } from "./storage.js";
import type { UploadSlots } from "./upload-url.js";

/** Per-tenant caps: stop mass uploads and runaway storage from one tenant. */
export const QUOTA = { maxOpenUploads: 10, maxAssets: 100, maxCleanBytes: 100 * 1024 * 1024 } as const;
const assets = (t: string) => db.collection(`tenants/${t}/assets`);
const OPEN = ["pending", "quarantined", "scan_failed", "processing"];

async function load(t: string, id: string) {
  // Looked up under the CALLER's tenant path only: another tenant's asset id simply does not exist here.
  if (!/^[0-9a-f-]{36}$/.test(id)) throw new ContentError(404, "NOT_FOUND", "Asset not found");
  const snap = await assets(t).doc(id).get();
  if (!snap.exists) throw new ContentError(404, "NOT_FOUND", "Asset not found");
  return { ref: snap.ref, data: snap.data()! };
}

/**
 * Without `uploads` the browser PUTs the bytes THROUGH this API (development / tests). With `uploads` the browser PUTs them
 * straight to the quarantine bucket with a short-lived signed URL, the through-the-API route does not exist, and finalize
 * first checks the object's size from metadata before a single byte is read.
 */
export function registerAssetRoutes(app: Express, store: ObjectStore, scanner: Scanner, uploadLimit: RequestHandler, uploads?: UploadSlots) {
  const base = "/api/tenants/:tenantId/sites/:siteId/assets";

  app.post(base, uploadLimit, guarded("content.edit", async (req: Req, p, t) => {
    const { size } = z.object({ size: z.number().int().positive(), contentType: z.string().max(100).optional() }).strict().parse(req.body);
    if (size > LIMITS.maxBytes) throw new ContentError(413, "TOO_LARGE", "File too large");
    const all = await assets(t).where("status", "!=", "deleted").get();
    const open = all.docs.filter(d => OPEN.includes(d.data().status)).length;
    const cleanBytes = all.docs.filter(d => d.data().status === "clean").reduce((n, d) => n + (d.data().outBytes as number), 0);
    if (open >= QUOTA.maxOpenUploads) throw new ContentError(409, "TOO_MANY_OPEN_UPLOADS", "Too many uploads in progress");
    if (all.size >= QUOTA.maxAssets || cleanBytes + size > QUOTA.maxCleanBytes) throw new ContentError(409, "QUOTA_EXCEEDED", "Storage quota reached");
    const id = randomUUID(); // server-generated name: no client-controlled path or file name anywhere
    const upload = uploads ? await uploads.create({ tenantId: t, assetId: id, declaredSize: size }) : undefined; // may throw: nothing is persisted yet
    await assets(t).doc(id).set({ id, status: "pending", ownerUid: p.uid, declaredSize: size, createdAt: new Date().toISOString() });
    return upload ? { assetId: id, upload } : { assetId: id };
  }, 201));

  // Stand-in for the signed-URL upload to the QUARANTINE bucket.
  if (!uploads) app.put(`${base}/:assetId/blob`, express.raw({ type: "application/octet-stream", limit: LIMITS.maxBytes }), guarded("content.edit", async (req: Req, _p, t) => {
    const { ref, data } = await load(t, String(req.params.assetId));
    if (data.status !== "pending") throw new ContentError(409, "INVALID_STATE", "Upload already received");
    const body = req.body as Buffer | undefined;
    if (!Buffer.isBuffer(body) || body.length === 0) throw new ContentError(400, "EMPTY_BODY", "Send the file as application/octet-stream");
    await store.put("quarantine", `${t}/${ref.id}`, body, "application/octet-stream");
    await ref.update({ status: "quarantined", size: body.length, receivedAt: new Date().toISOString() });
    return { assetId: ref.id, status: "quarantined" };
  }));

  app.post(`${base}/:assetId/finalize`, guarded("content.edit", async (req: Req, _p, t) => {
    const { ref, data: asset } = await load(t, String(req.params.assetId));
    const claimable = uploads ? ["pending", "quarantined", "scan_failed"] : ["quarantined", "scan_failed"];
    const prior = await db.runTransaction(async tx => { // exactly one concurrent finalize wins
      const st = (await tx.get(ref)).data()!.status as string;
      if (!claimable.includes(st)) return null;
      tx.update(ref, { status: "processing" }); return st;
    });
    if (prior === null) throw new ContentError(409, "INVALID_STATE", "Asset is not awaiting processing");
    const key = `${t}/${ref.id}`;
    // signed-upload mode: the object can never legitimately exceed what was declared (the bucket enforced the same range)
    const limit = uploads && typeof asset.declaredSize === "number" ? Math.min(LIMITS.maxBytes, asset.declaredSize) : LIMITS.maxBytes;
    const reject = async (reason: string) => { await store.delete("quarantine", key); await ref.update({ status: "rejected", reason }); return { assetId: ref.id, status: "rejected", reason }; };
    if (uploads) {
      const head = await store.head("quarantine", key); // size from metadata: nothing is downloaded yet
      if (!head) { await ref.update({ status: prior }); throw new ContentError(409, "UPLOAD_MISSING", "The file has not been uploaded"); }
      if (head.size > limit) return reject("TOO_LARGE");
      await ref.update({ size: head.size });
    }
    let raw: Buffer | null;
    try { raw = await store.get("quarantine", key, { maxBytes: limit }); }
    catch (e) { if (e instanceof ObjectTooLargeError) return reject("TOO_LARGE"); throw e; }
    if (!raw) { await ref.update({ status: "rejected", reason: "INVALID_IMAGE" }); throw new ContentError(409, "INVALID_STATE", "Upload missing"); }
    const r = await processImage(raw, scanner);
    if (r.ok) {
      await store.put("clean", `${t}/${ref.id}.webp`, r.out, "image/webp"); // only now does anything exist in the clean zone
      await store.delete("quarantine", `${t}/${ref.id}`);
      await ref.update({ status: "clean", width: r.width, height: r.height, outBytes: r.out.length, cleanedAt: new Date().toISOString() });
      return { assetId: ref.id, status: "clean", width: r.width, height: r.height };
    }
    await ref.update({ status: r.final ? "rejected" : "scan_failed", reason: r.reason });
    return { assetId: ref.id, status: r.final ? "rejected" : "scan_failed", reason: r.reason };
  }));

  app.get(`${base}/:assetId`, guarded("content.read", async (req: Req, _p, t) => {
    const { data } = await load(t, String(req.params.assetId));
    return { assetId: data.id, status: data.status, reason: data.reason ?? null, width: data.width ?? null, height: data.height ?? null };
  }));

  app.get(`${base}/:assetId/file`, guarded("content.read", async (req: Req, _p, t) => {
    const { ref, data } = await load(t, String(req.params.assetId));
    if (data.status !== "clean") throw new ContentError(404, "NOT_FOUND", "Asset not available"); // only clean bytes are ever served
    const bytes = await store.get("clean", `${t}/${ref.id}.webp`);
    if (!bytes) throw new ContentError(404, "NOT_FOUND", "Asset not available");
    return new Binary("image/webp", bytes);
  }));

  // Soft delete only: bytes stay in the clean zone for restore; hard purge is a separate gated job.
  app.delete(`${base}/:assetId`, guarded("content.edit", async (req: Req, p, t) => {
    const { ref } = await load(t, String(req.params.assetId));
    // An asset that the draft or the live version still uses cannot be deleted: it would break the site.
    const content = db.collection(`tenants/${t}/sites/${String(req.params.siteId)}/content`);
    const inUse = (await Promise.all([content.doc("draft").get(), content.doc("current").get()])).some(s => Object.values((s.data()?.values ?? {}) as Record<string, unknown>).includes(ref.id));
    if (inUse) throw new ContentError(409, "ASSET_IN_USE", "Remove the image from the content before deleting it");
    await ref.update({ status: "deleted", deletedAt: new Date().toISOString(), deletedBy: p.uid });
    return { assetId: ref.id, status: "deleted" };
  }));
}
