import { createHash, randomBytes } from "node:crypto";
import type { Express, Request, Response } from "express";
import { z } from "zod";
import { ContentError } from "./content.js";
import { db } from "./firebase.js";
import type { Member, Principal } from "./types.js";

/**
 * Review sessions: how the visual-review overlay on a client's SITE (another origin) talks to the Portal without ever holding the
 * client's real sign-in token. A signed-in client mints a short-lived opaque token for ONE tenant + ONE site + ONE site origin.
 *  - Only a SHA-256 hash is stored (`reviewSessions/{hash}`), never the token.
 *  - The token works only on that site's feedback routes, and never on approval or on minting another session (see `inReviewScope`).
 *  - It is bound to the site origin: a request from any other browser origin is refused.
 *  - Authority is re-read on every request from the member record of the user who minted it (disabled / removed = dead at once).
 */
export const REVIEW_TOKEN_PREFIX = "plr_";
export const REVIEW_TTL_MS = 60 * 60 * 1000;
/**
 * New tokens look like plr_<tenantId>.<siteId>.<secret>. The first two parts are a ROUTING HINT only: they tell the overlay on the client's site which
 * tenant/site its requests go to, so one site copy can serve several clients. They grant nothing: the server looks the whole token up by its hash and
 * takes tenant, site, account and origin from the stored session; a hint that disagrees with it is refused. Tokens without a hint (issued earlier) still work.
 */
const HINTED = /^plr_([A-Za-z0-9_-]{1,64})\.([A-Za-z0-9_-]{1,40})\.[A-Za-z0-9_-]{20,}$/;
export const reviewHint = (token: string): { tenantId: string; siteId: string } | null => { const m = HINTED.exec(token); return m ? { tenantId: m[1]!, siteId: m[2]! } : null; };
const hash = (token: string) => createHash("sha256").update(token).digest("hex");
const sessions = () => db.collection("reviewSessions");

const mintInput = z.object({ origin: z.string().max(200) }).strict();

export async function mintReviewSession(tenantId: string, siteId: string, p: Principal, body: unknown) {
  const { origin } = mintInput.parse(body);
  const allowed = (await db.doc(`tenants/${tenantId}/sites/${siteId}`).get()).data()?.allowedOrigins;
  if (!Array.isArray(allowed) || !allowed.includes(origin)) throw new ContentError(400, "ORIGIN_NOT_ALLOWED", "This site address is not registered for review");
  const token = `${REVIEW_TOKEN_PREFIX}${tenantId}.${siteId}.${randomBytes(32).toString("base64url")}`;
  const expiresAt = new Date(Date.now() + REVIEW_TTL_MS).toISOString();
  await sessions().doc(hash(token)).set({ tenantId, siteId, uid: p.uid, origin, createdAt: new Date().toISOString(), expiresAt });
  return { token, expiresAt };
}

/** A review token may only reach the feedback routes of its own site, minus approval, minting and staff-only routes (which its role refuses anyway). */
export function inReviewScope(path: string, tenantId: string, siteId: string): boolean {
  const prefix = `/tenants/${tenantId}/sites/${siteId}/feedback`;
  if (path !== prefix && !path.startsWith(prefix + "/")) return false;
  const rest = path.slice(prefix.length);
  return !(rest === "/approval" || rest === "/publish-authorization" || rest.startsWith("/review-session"));
}

export type ReviewResult = { ok: true; principal: Principal & { review: { tenantId: string; siteId: string } } } | { ok: false };

export async function resolveReviewSession(token: string, origin: string | undefined, path: string): Promise<ReviewResult> {
  const s = (await sessions().doc(hash(token)).get()).data();
  if (!s || typeof s.expiresAt !== "string" || Date.parse(s.expiresAt) <= Date.now()) return { ok: false };
  if (!origin || origin !== s.origin) return { ok: false };
  const hint = reviewHint(token);                                                    // routing hint: never trusted, only checked against the stored session
  if (token.includes(".") && (!hint || hint.tenantId !== s.tenantId || hint.siteId !== s.siteId)) return { ok: false };
  if (!inReviewScope(path, s.tenantId, s.siteId)) return { ok: false };
  const m = (await db.doc(`members/${s.uid}`).get()).data() as Member | undefined;
  if (!m || m.role !== "client" || m.disabled || !m.tenantIds.includes(s.tenantId)) return { ok: false };
  return { ok: true, principal: { uid: s.uid, role: "client", member: m, mfaOk: true, review: { tenantId: s.tenantId, siteId: s.siteId } } };
}

/** CORS for the feedback routes: only the origins registered for that site, and only the headers/methods the overlay needs. */
export function registerFeedbackCors(app: Express) {
  const re = /^\/api\/tenants\/([^/]+)\/sites\/([^/]+)\/feedback(\/|$)/;
  const origins = async (t: string, s: string): Promise<string[]> => {
    const o = (await db.doc(`tenants/${t}/sites/${s}`).get()).data()?.allowedOrigins;
    return Array.isArray(o) ? o.filter((x): x is string => typeof x === "string") : [];
  };
  const apply = async (req: Request, res: Response, preflight: boolean) => {
    const m = re.exec(req.originalUrl.split("?")[0]!), origin = req.get("Origin");
    res.set("Vary", "Origin");
    if (!m || !origin) return;
    try {
      if (!(await origins(decodeURIComponent(m[1]!), decodeURIComponent(m[2]!))).includes(origin)) return;
    } catch { return; }
    res.set("Access-Control-Allow-Origin", origin);
    if (preflight) res.set({ "Access-Control-Allow-Methods": "GET,POST,PUT,DELETE", "Access-Control-Allow-Headers": "Authorization,Content-Type", "Access-Control-Max-Age": "600" });
  };
  app.use("/api/tenants", async (req, res, next) => {
    if (req.method === "OPTIONS") { await apply(req, res, true); return void res.status(204).end(); }
    await apply(req, res, false); next();
  });
}
