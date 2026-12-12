import type { NextFunction, Request, Response } from "express";
import { ZodError } from "zod";
import type { DecodedIdToken } from "firebase-admin/auth";
import { db } from "./firebase.js";
import { audit } from "./audit.js";
import { authorize } from "./authorize.js";
import { REVIEW_TOKEN_PREFIX, resolveReviewSession } from "./review-session.js";
import { ContentError } from "./content.js";
import type { Action, Member, Principal } from "./types.js";

export type Req = Request & { principal?: Principal; identity?: { uid: string; email: string; emailVerified: boolean } };

/** A handler may return this to send raw bytes (e.g. a clean image) instead of JSON. */
export class Binary { constructor(readonly contentType: string, readonly body: Buffer) {} }

export interface AuthDeps { verify: (token: string) => Promise<DecodedIdToken>; mfaMode: "off" | "staff"; review?: boolean }
/** Second factor present in the ID token (set by Firebase/Identity Platform after MFA sign-in). */
export const hasSecondFactor = (d: { firebase?: { sign_in_second_factor?: string } }) => Boolean(d.firebase?.sign_in_second_factor);

/**
 * Verifies the ID token (with revocation check). requireMember=true also loads the membership from the
 * server-side store and applies the MFA policy (staff = owner/admin must have a second factor).
 * requireMember=false is for the invitation-claim route only: a brand-new user has no membership yet.
 */
export function makeAuthenticate(deps: AuthDeps, requireMember = true) {
  return async (req: Req, res: Response, next: NextFunction) => {
    const m = /^Bearer (.+)$/.exec(req.header("authorization") ?? "");
    if (!m) return void res.status(401).json({ error: { code: "UNAUTHENTICATED" } });
    try {
      if (deps.review && requireMember && m[1]!.startsWith(REVIEW_TOKEN_PREFIX)) { // scoped review-overlay session, not a Firebase sign-in
        const r = await resolveReviewSession(m[1]!, req.get("Origin"), req.path);
        if (!r.ok) return void res.status(401).json({ error: { code: "UNAUTHENTICATED" } });
        req.principal = r.principal; return next();
      }
      const decoded = await deps.verify(m[1]!);
      req.identity = { uid: decoded.uid, email: (decoded.email ?? "").toLowerCase(), emailVerified: decoded.email_verified === true };
      if (!requireMember) return next();
      const snap = await db.doc(`members/${decoded.uid}`).get();
      // No membership doc = no access at all. Roles are never read from the token or the request.
      if (!snap.exists) { await audit({ actorUid: decoded.uid, tenantId: null, action: "auth.no_membership", outcome: "denied" }); return void res.status(403).json({ error: { code: "FORBIDDEN" } }); }
      const member = snap.data() as Member;
      const mfaOk = deps.mfaMode === "off" || member.role === "client" || hasSecondFactor(decoded as never);
      req.principal = { uid: decoded.uid, role: member.role, member, mfaOk };
      next();
    } catch (e) {
      if (process.env.PORTAL_LIVE_DEBUG) console.error(`[auth] rejected: ${(e as Error).name} ${(e as { code?: string }).code ?? ""} ${(e as Error).message.replace(/Bearers+S+/g, "Bearer ***").slice(0, 160)}`); // live-check diagnostics only; never prints tokens
      res.status(401).json({ error: { code: "UNAUTHENTICATED" } });
    }
  };
}

/** Wraps a handler: authorize -> run -> audit. A route that skips authorize() cannot be written this way. */
export function guarded(action: Action, handler: (req: Req, p: Principal, tenantId: string, siteId: string) => Promise<unknown>, status = 200) {
  return async (req: Req, res: Response) => {
    const p = req.principal!;
    const tenantId = String(req.params.tenantId ?? ""), siteId = String(req.params.siteId ?? "");
    try {
      // a tenant whose restore is running (or was cut off) is never served half-replaced: 503, or automatic recovery first. Only for people
      // who belong to that tenant, and before authorize() (a half-replaced tenant would otherwise look like 404): nobody else learns of it.
      if (tenantId && action !== "backup.restore" && (p.role === "owner" || p.member.tenantIds?.includes(tenantId))) await (req.app.locals.restoreGate as ((t: string) => Promise<void>) | undefined)?.(tenantId);
      const d = await authorize(p, action, tenantId);
      if (!d.ok) { await audit({ actorUid: p.uid, tenantId, action, outcome: "denied", detail: { code: d.code } }); return void res.status(d.status).json({ error: { code: d.code } }); }
      const data = await handler(req, p, tenantId, siteId);
      await audit({ actorUid: p.uid, tenantId, action, outcome: "allowed", detail: { siteId } });
      if (data instanceof Binary) return void res.status(status).type(data.contentType).set({ "Content-Disposition": "inline", "Content-Security-Policy": "default-src 'none'; sandbox" }).send(data.body);
      res.status(status).json({ data });
    } catch (e) {
      if (e instanceof ContentError) { await audit({ actorUid: p.uid, tenantId, action, outcome: "denied", detail: { code: e.code } }); return void res.status(e.status).json({ error: { code: e.code, message: e.message } }); }
      if (e instanceof ZodError) return void res.status(400).json({ error: { code: "INVALID_REQUEST" } });
      await audit({ actorUid: p.uid, tenantId, action, outcome: "error" });
      res.status(500).json({ error: { code: "INTERNAL" } }); // generic: never leak internals
    }
  };
}
