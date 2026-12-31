import { createHash, randomBytes } from "node:crypto";
import type { Express, Request, Response } from "express";
import { z } from "zod";
import { ContentError } from "./content.js";
import { db } from "./firebase.js";
import type { Member, Principal } from "./types.js";

/**
 * Review sessions: how the visual-review overlay on a client's SITE (another origin) talks to the Portal without ever holding the
 * client's real sign-in token. A signed-in client mints a short-lived opaque token for ONE tenant + ONE site + ONE site origin.
 *  - The link the client opens carries only a CODE: valid for two minutes, exchanged once (`reviewCodes/{hash}`) for the session token.
 *    A link that was copied, logged or kept in history is worthless after that. Signing out of the Portal ends every code and session of the user.
 *  - Only SHA-256 hashes are stored (`reviewSessions/{hash}`), never a code or a token.
 *  - The token works only on that site's feedback routes, and never on approval or on minting another session (see `inReviewScope`).
 *  - It is bound to the site origin: a request from any other browser origin is refused.
 *  - Authority is re-read on every request from the member record of the user who minted it (disabled / removed = dead at once).
 */
export const REVIEW_TOKEN_PREFIX = "plr_";
export const REVIEW_CODE_PREFIX = "plx_";
export const REVIEW_CODE_TTL_MS = 2 * 60 * 1000;
export const REVIEW_TTL_MS = 60 * 60 * 1000;
/**
 * New tokens look like plr_<tenantId>.<siteId>.<secret>. The first two parts are a ROUTING HINT only: they tell the overlay on the client's site which
 * tenant/site its requests go to, so one site copy can serve several clients. They grant nothing: the server looks the whole token up by its hash and
 * takes tenant, site, account and origin from the stored session; a token without the hint, or with one that disagrees with the session, is refused.
 */
const HINTED = /^plr_([A-Za-z0-9_-]{1,64})\.([A-Za-z0-9_-]{1,40})\.[A-Za-z0-9_-]{20,}$/;
export const reviewHint = (token: string): { tenantId: string; siteId: string } | null => { const m = HINTED.exec(token); return m ? { tenantId: m[1]!, siteId: m[2]! } : null; };
const hash = (token: string) => createHash("sha256").update(token).digest("hex");
const sessions = () => db.collection("reviewSessions");

// `ttlAt` is the field a Firestore TTL policy deletes by (a real timestamp, unlike the ISO strings the checks read).
const ttlAt = (iso: string, graceMs = 60 * 60 * 1000) => new Date(Date.parse(iso) + graceMs);
/** Expired codes and sessions of this user are removed whenever they ask for a new link. Housekeeping only: a failure never blocks the link. */
async function sweepExpired(uid: string) {
  try {
    for (const col of [codes(), sessions()]) {
      const old = (await col.where("uid", "==", uid).limit(400).get()).docs.filter(d => !(Date.parse(d.data().expiresAt) > Date.now()));
      if (!old.length) continue;
      const batch = db.batch(); old.forEach(d => batch.delete(d.ref)); await batch.commit();
    }
  } catch (e) { console.warn(JSON.stringify({ severity: "WARNING", event: "review.sweep_failed", message: (e as Error).message })); }
}

const mintInput = z.object({ origin: z.string().max(200) }).strict();

const codes = () => db.collection("reviewCodes");
// One mark per user, written at sign-out BEFORE anything is deleted: a code or session created before it is refused even if the deletion missed it.
const revocation = (uid: string) => db.doc(`reviewRevocations/${uid}`);
const revoked = (createdAt: unknown, mark: FirebaseFirestore.DocumentData | undefined) => !!mark && !(typeof createdAt === "string" && createdAt > mark.at);
const originAllowed = (site: FirebaseFirestore.DocumentData | undefined, origin: string) => Array.isArray(site?.allowedOrigins) && site.allowedOrigins.includes(origin);
const secret = (prefix: string, tenantId: string, siteId: string) => `${prefix}${tenantId}.${siteId}.${randomBytes(32).toString("base64url")}`;

/** Signed-in client: a one-time code for one registered site origin. */
export async function mintReviewSession(tenantId: string, siteId: string, p: Principal, body: unknown) {
  const { origin } = mintInput.parse(body);
  const allowed = (await db.doc(`tenants/${tenantId}/sites/${siteId}`).get()).data()?.allowedOrigins;
  if (!Array.isArray(allowed) || !allowed.includes(origin)) throw new ContentError(400, "ORIGIN_NOT_ALLOWED", "This site address is not registered for review");
  const code = secret(REVIEW_CODE_PREFIX, tenantId, siteId);
  const expiresAt = new Date(Date.now() + REVIEW_CODE_TTL_MS).toISOString();
  await sweepExpired(p.uid);
  await codes().doc(hash(code)).set({ tenantId, siteId, uid: p.uid, origin, createdAt: new Date().toISOString(), expiresAt, ttlAt: ttlAt(expiresAt) });
  return { code, expiresAt };
}

const exchangeInput = z.object({ code: z.string().max(200) }).strict();

/** No sign-in: the code is the credential. One transaction consumes it, so two requests cannot both get a session. null = refused (no reason is given). */
export async function exchangeReviewCode(tenantId: string, siteId: string, origin: string | undefined, body: unknown): Promise<{ token: string; expiresAt: string } | null> {
  const parsed = exchangeInput.safeParse(body);
  if (!parsed.success || !parsed.data.code.startsWith(REVIEW_CODE_PREFIX) || !origin) return null;
  const ref = codes().doc(hash(parsed.data.code));
  return db.runTransaction(async tx => {
    const c = (await tx.get(ref)).data();
    if (!c || c.tenantId !== tenantId || c.siteId !== siteId || c.origin !== origin) return null; // a wrong address does not use the code up
    const m = (await tx.get(db.doc(`members/${c.uid}`))).data() as Member | undefined;
    const site = (await tx.get(db.doc(`tenants/${tenantId}/sites/${siteId}`))).data(), mark = (await tx.get(revocation(c.uid))).data();
    tx.delete(ref);
    if (!originAllowed(site, origin) || revoked(c.createdAt, mark)) return null;
    if (typeof c.expiresAt !== "string" || Date.parse(c.expiresAt) <= Date.now()) return null;
    if (!m || m.role !== "client" || m.disabled || !m.tenantIds.includes(tenantId)) return null;
    const token = secret(REVIEW_TOKEN_PREFIX, tenantId, siteId), expiresAt = new Date(Date.now() + REVIEW_TTL_MS).toISOString();
    tx.set(sessions().doc(hash(token)), { tenantId, siteId, uid: c.uid, origin, createdAt: new Date().toISOString(), expiresAt, ttlAt: ttlAt(expiresAt) });
    return { token, expiresAt };
  });
}

/** Sign-out and access removal: every unused code and every live session of this user stops working. */
export async function revokeReviewSessions(uid: string): Promise<{ revoked: number }> {
  const at = new Date().toISOString();
  await revocation(uid).set({ at, ttlAt: ttlAt(at, 24 * 60 * 60 * 1000) }); // kept well past the longest session it has to shut
  let count = 0;
  for (const col of [codes(), sessions()]) {
    for (;;) {
      const page = await col.where("uid", "==", uid).limit(400).get();
      if (page.empty) break;
      const batch = db.batch(); page.docs.forEach(d => batch.delete(d.ref)); await batch.commit();
      count += page.size;
    }
  }
  return { revoked: count };
}

/** What the overlay uses, and nothing else. An exact, case-sensitive list: Express matches "/approval/" and "/Approval" too, so naming what is forbidden is not enough. */
const REVIEW_PATHS = [/^$/, /^\/rounds\/\d{1,3}\/items$/, /^\/rounds\/\d{1,3}\/items\/[0-9a-f-]{36}$/, /^\/rounds\/\d{1,3}\/submit$/, /^\/attachments$/, /^\/attachments\/[A-Za-z0-9_-]{1,128}(\/(blob|finalize|file))?$/];
export function inReviewScope(path: string, tenantId: string, siteId: string): boolean {
  const prefix = `/tenants/${tenantId}/sites/${siteId}/feedback`;
  if (path !== prefix && !path.startsWith(prefix + "/")) return false;
  const rest = path.slice(prefix.length);
  return REVIEW_PATHS.some(re => re.test(rest));
}

export type ReviewResult = { ok: true; principal: Principal & { review: { tenantId: string; siteId: string } } } | { ok: false };

export async function resolveReviewSession(token: string, origin: string | undefined, path: string): Promise<ReviewResult> {
  const s = (await sessions().doc(hash(token)).get()).data();
  if (!s || typeof s.expiresAt !== "string" || Date.parse(s.expiresAt) <= Date.now()) return { ok: false };
  if (!origin || origin !== s.origin) return { ok: false };
  const hint = reviewHint(token);                                                    // routing hint: never trusted, only checked against the stored session
  if (!hint || hint.tenantId !== s.tenantId || hint.siteId !== s.siteId) return { ok: false };
  if (!inReviewScope(path, s.tenantId, s.siteId)) return { ok: false };
  if (!originAllowed((await db.doc(`tenants/${s.tenantId}/sites/${s.siteId}`).get()).data(), s.origin)) return { ok: false }; // an address removed from the site shuts at once
  if (revoked(s.createdAt, (await revocation(s.uid).get()).data())) return { ok: false };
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
