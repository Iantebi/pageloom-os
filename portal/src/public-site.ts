import { randomBytes } from "node:crypto";
import type { Express, Request, Response } from "express";
import { db } from "./firebase.js";
import { rateLimit, type LimitConfig } from "./rate-limit.js";
import type { ObjectStore } from "./storage.js";

/**
 * Public, read-only access to PUBLISHED content only.
 *   GET /public/:publicId/latest.json      -> the live version's JSON (what the last publish wrote)
 *   GET /public/:publicId/v<N>/<asset>.webp -> an image copied into the published zone at publish time
 * Never reads drafts, Firestore content, the clean/quarantine zones, or anything of another site. The URL
 * carries an unguessable public id (not the internal tenant id); the id -> (tenant, site) mapping lives in
 * `publicSites/{publicId}` (server-only, deny-all to clients).
 */
export const newPublicId = () => randomBytes(24).toString("base64url"); // 32 chars
const ID = /^[A-Za-z0-9_-]{32}$/;
const POINTER_PATH = /^v[1-9][0-9]{0,8}\.json$/;
const IMAGE_PATH = /^v[1-9][0-9]{0,8}\/[0-9a-f-]{36}\.webp$/;
const MAX_JSON = 256 * 1024, MAX_IMAGE = 8 * 1024 * 1024;

/** Registers the mapping. Idempotent for the same site. */
export async function registerPublicSite(tenantId: string, siteId: string, publicId = newPublicId()) {
  await db.doc(`publicSites/${publicId}`).create({ tenantId, siteId, createdAt: new Date().toISOString() });
  await db.doc(`tenants/${tenantId}/sites/${siteId}`).set({ publicId }, { merge: true });
  return publicId;
}

async function resolve(publicId: string): Promise<{ tenantId: string; siteId: string } | null> {
  if (!ID.test(publicId)) return null;
  const d = (await db.doc(`publicSites/${publicId}`).get()).data();
  return d && typeof d.tenantId === "string" && typeof d.siteId === "string" ? { tenantId: d.tenantId, siteId: d.siteId } : null;
}

const notFound = (res: Response) => void res.status(404).set("Cache-Control", "no-store").json({ error: { code: "NOT_FOUND" } });

export function registerPublicRoutes(app: Express, store: ObjectStore, limit: LimitConfig) {
  const byIp = (r: Request) => r.ip ?? "unknown";
  app.use("/public", rateLimit("public", limit, byIp), (req, res, next) => {
    res.set({ "Access-Control-Allow-Origin": "*", "X-Content-Type-Options": "nosniff", "Cross-Origin-Resource-Policy": "cross-origin", "Content-Security-Policy": "default-src 'none'" });
    if (req.method !== "GET" && req.method !== "HEAD") return void res.status(405).set("Allow", "GET, HEAD").json({ error: { code: "METHOD_NOT_ALLOWED" } });
    next();
  });

  app.get("/public/:publicId/latest.json", async (req, res) => {
    try {
      const site = await resolve(req.params.publicId!);
      if (!site) return notFound(res);
      const prefix = `${site.tenantId}/${site.siteId}`;
      const ptrBytes = await store.get("published", `${prefix}/latest.json`, { maxBytes: 4096 });
      if (!ptrBytes) return notFound(res);
      const ptr = JSON.parse(ptrBytes.toString("utf8")) as { path?: unknown };
      if (typeof ptr.path !== "string" || !POINTER_PATH.test(ptr.path)) return notFound(res);
      const body = await store.get("published", `${prefix}/${ptr.path}`, { maxBytes: MAX_JSON });
      if (!body) return notFound(res);
      res.set({ "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-cache" }).send(body);
    } catch { res.status(502).set("Cache-Control", "no-store").json({ error: { code: "UNAVAILABLE" } }); }
  });

  app.get("/public/:publicId/:version/:file", async (req, res) => {
    try {
      const rel = `${req.params.version}/${req.params.file}`;
      if (!IMAGE_PATH.test(rel)) return notFound(res);
      const site = await resolve(req.params.publicId!);
      if (!site) return notFound(res);
      const bytes = await store.get("published", `${site.tenantId}/${site.siteId}/${rel}`, { maxBytes: MAX_IMAGE });
      if (!bytes) return notFound(res);
      // version + asset id are immutable once published, so images can be cached hard.
      res.set({ "Content-Type": "image/webp", "Cache-Control": "public, max-age=31536000, immutable" }).send(bytes);
    } catch { res.status(502).set("Cache-Control", "no-store").json({ error: { code: "UNAVAILABLE" } }); }
  });

  app.use("/public", (_req, res) => notFound(res));
}
