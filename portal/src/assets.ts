import { randomUUID } from "node:crypto";
import express, { type Express, type RequestHandler } from "express";
import { z } from "zod";
import { db } from "./firebase.js";
import { ContentError } from "./content.js";
import { Binary, guarded, type Req } from "./http.js";
import { LIMITS } from "./media.js";
import { processQuarantined, type Processor } from "./processing.js";
import type { ObjectStore, Scanner } from "./storage.js";
import type { UploadSlots } from "./upload-url.js";
import { FEEDBACK_LIMITS } from "./feedback.js";

/** Per-tenant caps: stop mass uploads and runaway storage from one tenant. */
export const QUOTA = { maxOpenUploads: 10, maxAssets: 100, maxCleanBytes: 100 * 1024 * 1024 } as const;
/** Feedback attachments use the same collection and pipeline, but never count against the content quota (and vice versa). */
export const FEEDBACK_QUOTA = { maxOpenUploads: 10, maxAssets: 300, maxCleanBytes: 400 * 1024 * 1024 } as const;
const assets = (t: string) => db.collection(`tenants/${t}/assets`);
const OPEN = ["pending", "quarantined", "scan_failed", "processing"];
/** An upload left unfinished this long no longer holds an open slot, so interrupted uploads can never lock a client out. */
export const STALE_UPLOAD_MS = 30 * 60 * 1000;
const stale = (createdAt: unknown) => !(Date.now() - Date.parse(String(createdAt)) < STALE_UPLOAD_MS);

type Kind = "content" | "feedback";
/** Assets written before kinds existed are content. */
const kindOf = (d: FirebaseFirestore.DocumentData): Kind => (d.kind ?? "content") as Kind;

/** One family of asset routes: the same upload, scan, re-encode and serve pipeline with its own paths, permissions, quota and "in use" rule. */
interface Family {
  kind: Kind;
  base: string;
  quota: { readonly maxOpenUploads: number; readonly maxAssets: number; readonly maxCleanBytes: number };
  read: "content.read" | "feedback.read";
  write: "content.edit" | "feedback.write";
  inUse: (t: string, siteId: string, assetId: string) => Promise<boolean>;
}

const contentInUse = async (t: string, siteId: string, assetId: string) => {
  const content = db.collection(`tenants/${t}/sites/${siteId}/content`);
  return (await Promise.all([content.doc("draft").get(), content.doc("current").get()])).some(s => Object.values((s.data()?.values ?? {}) as Record<string, unknown>).includes(assetId));
};
/** A feedback attachment cannot be deleted while any item (in any round) still references it. Items are locked once submitted, so a submitted reference is permanent. */
const feedbackInUse = async (t: string, siteId: string, assetId: string) => {
  for (let n = 1; n <= FEEDBACK_LIMITS.maxRounds; n++) {
    const hit = await db.collection(`tenants/${t}/feedback/${siteId}/rounds/${n}/items`).where("attachments", "array-contains", assetId).limit(1).get();
    if (!hit.empty) return true;
  }
  return false;
};

/**
 * Without `uploads` the browser PUTs the bytes THROUGH this API (development / tests). With `uploads` the browser PUTs them
 * straight to the quarantine bucket with a short-lived signed URL, the through-the-API route does not exist, and finalize
 * first checks the object's size from metadata before a single byte is read.
 */
export function registerAssetRoutes(app: Express, store: ObjectStore, scanner: Scanner, uploadLimit: RequestHandler, uploads?: UploadSlots, remote?: Processor) {
  const site = "/api/tenants/:tenantId/sites/:siteId";
  registerFamily(app, store, scanner, uploadLimit, uploads, remote, { kind: "content", base: `${site}/assets`, quota: QUOTA, read: "content.read", write: "content.edit", inUse: contentInUse });
  registerFamily(app, store, scanner, uploadLimit, uploads, remote, { kind: "feedback", base: `${site}/feedback/attachments`, quota: FEEDBACK_QUOTA, read: "feedback.read", write: "feedback.write", inUse: feedbackInUse });
}

function registerFamily(app: Express, store: ObjectStore, scanner: Scanner, uploadLimit: RequestHandler, uploads: UploadSlots | undefined, remote: Processor | undefined, f: Family) {
  // Everything that needs the quarantine bucket runs through ONE function: in-process by default, or in the private scan service.
  const process: Processor = remote ?? (a => processQuarantined(store, scanner, a));
  const { base, quota } = f;

  async function load(t: string, siteId: string, id: string) {
    // Looked up under the CALLER's tenant path only: another tenant's asset id simply does not exist here.
    // A route family only ever sees its own kind (and, for feedback, its own site): the other family's ids look missing.
    if (!/^[0-9a-f-]{36}$/.test(id)) throw new ContentError(404, "NOT_FOUND", "Asset not found");
    const snap = await assets(t).doc(id).get();
    if (!snap.exists || kindOf(snap.data()!) !== f.kind || (f.kind === "feedback" && snap.data()!.siteId !== siteId)) throw new ContentError(404, "NOT_FOUND", "Asset not found");
    return { ref: snap.ref, data: snap.data()! };
  }

  app.post(base, uploadLimit, guarded(f.write, async (req: Req, p, t, s) => {
    const { size } = z.object({ size: z.number().int().positive(), contentType: z.string().max(100).optional() }).strict().parse(req.body);
    if (size > LIMITS.maxBytes) throw new ContentError(413, "TOO_LARGE", "File too large");
    // a reservation that never received its file and has gone stale holds nothing: it counts toward no limit (and can no longer be finalized)
    const all = (await assets(t).where("status", "!=", "deleted").get()).docs.filter(d => kindOf(d.data()) === f.kind && d.data().status !== "purged" && !(d.data().status === "pending" && stale(d.data().createdAt)));
    const open = all.filter(d => OPEN.includes(d.data().status) && !stale(d.data().createdAt)).length;
    const cleanBytes = all.filter(d => d.data().status === "clean").reduce((n, d) => n + (d.data().outBytes as number), 0);
    if (open >= quota.maxOpenUploads) throw new ContentError(409, "TOO_MANY_OPEN_UPLOADS", "Too many uploads in progress");
    if (all.length >= quota.maxAssets || cleanBytes + size > quota.maxCleanBytes) throw new ContentError(409, "QUOTA_EXCEEDED", "Storage quota reached");
    const id = randomUUID(); // server-generated name: no client-controlled path or file name anywhere
    const upload = uploads ? await uploads.create({ tenantId: t, assetId: id, declaredSize: size }) : undefined; // may throw: nothing is persisted yet
    await assets(t).doc(id).set({ id, kind: f.kind, siteId: s, status: "pending", ownerUid: p.uid, declaredSize: size, createdAt: new Date().toISOString() });
    return upload ? { assetId: id, upload } : { assetId: id };
  }, 201));

  // Stand-in for the signed-URL upload to the QUARANTINE bucket.
  if (!uploads) app.put(`${base}/:assetId/blob`, express.raw({ type: "application/octet-stream", limit: LIMITS.maxBytes }), guarded(f.write, async (req: Req, _p, t, s) => {
    const { ref, data } = await load(t, s, String(req.params.assetId));
    if (data.status !== "pending" || stale(data.createdAt)) throw new ContentError(409, "INVALID_STATE", "Upload already received or expired");
    const body = req.body as Buffer | undefined;
    if (!Buffer.isBuffer(body) || body.length === 0) throw new ContentError(400, "EMPTY_BODY", "Send the file as application/octet-stream");
    await store.put("quarantine", `${t}/${ref.id}`, body, "application/octet-stream");
    await ref.update({ status: "quarantined", size: body.length, receivedAt: new Date().toISOString() });
    return { assetId: ref.id, status: "quarantined" };
  }));

  app.post(`${base}/:assetId/finalize`, guarded(f.write, async (req: Req, _p, t, s) => {
    const { ref, data: asset } = await load(t, s, String(req.params.assetId));
    const claimable = uploads ? ["pending", "quarantined", "scan_failed"] : ["quarantined", "scan_failed"];
    const prior = await db.runTransaction(async tx => { // exactly one concurrent finalize wins
      const st = (await tx.get(ref)).data()!.status as string;
      if (!claimable.includes(st) || (st === "pending" && stale(asset.createdAt))) return null;
      tx.update(ref, { status: "processing" }); return st;
    });
    if (prior === null) throw new ContentError(409, "INVALID_STATE", "Asset is not awaiting processing");
    // signed-upload mode: the object can never legitimately exceed what was declared (the bucket enforced the same range)
    const limit = uploads && typeof asset.declaredSize === "number" ? Math.min(LIMITS.maxBytes, asset.declaredSize) : LIMITS.maxBytes;
    const r = await process({ tenantId: t, assetId: ref.id, limit, checkHead: !!uploads });
    if ("size" in r && typeof r.size === "number") await ref.update({ size: r.size });
    switch (r.outcome) {
      case "upload_missing": await ref.update({ status: prior }); throw new ContentError(409, "UPLOAD_MISSING", "The file has not been uploaded");
      case "object_missing": await ref.update({ status: "rejected", reason: "INVALID_IMAGE" }); throw new ContentError(409, "INVALID_STATE", "Upload missing");
      case "clean":
        await ref.update({ status: "clean", width: r.width, height: r.height, outBytes: r.outBytes, cleanedAt: new Date().toISOString() });
        return { assetId: ref.id, status: "clean", width: r.width, height: r.height };
      case "rejected": await ref.update({ status: "rejected", reason: r.reason }); return { assetId: ref.id, status: "rejected", reason: r.reason };
      case "scan_failed": await ref.update({ status: "scan_failed", reason: r.reason }); return { assetId: ref.id, status: "scan_failed", reason: r.reason };
    }
  }));

  app.get(`${base}/:assetId`, guarded(f.read, async (req: Req, _p, t, s) => {
    const { data } = await load(t, s, String(req.params.assetId));
    return { assetId: data.id, status: data.status, reason: data.reason ?? null, width: data.width ?? null, height: data.height ?? null };
  }));

  app.get(`${base}/:assetId/file`, guarded(f.read, async (req: Req, _p, t, s) => {
    const { ref, data } = await load(t, s, String(req.params.assetId));
    if (data.status !== "clean") throw new ContentError(404, "NOT_FOUND", "Asset not available"); // only clean bytes are ever served
    const bytes = await store.get("clean", `${t}/${ref.id}.webp`);
    if (!bytes) throw new ContentError(404, "NOT_FOUND", "Asset not available");
    return new Binary("image/webp", bytes);
  }));

  // Soft delete only: bytes stay in the clean zone for restore; hard purge is a separate gated job.
  app.delete(`${base}/:assetId`, guarded(f.write, async (req: Req, p, t, s) => {
    const { ref, data } = await load(t, s, String(req.params.assetId));
    if (data.status === "purged") return { assetId: ref.id, status: "purged" }; // already removed by the retention policy; keep its purge record
    // An asset that the draft or the live version (or a feedback item) still uses cannot be deleted.
    if (await f.inUse(t, s, ref.id)) throw new ContentError(409, "ASSET_IN_USE", f.kind === "content" ? "Remove the image from the content before deleting it" : "Remove the attachment from its item before deleting it");
    await ref.update({ status: "deleted", deletedAt: new Date().toISOString(), deletedBy: p.uid });
    return { assetId: ref.id, status: "deleted" };
  }));
}
