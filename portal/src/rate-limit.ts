import { createHash } from "node:crypto";
import type { NextFunction, Request, RequestHandler, Response } from "express";
import { audit } from "./audit.js";
import { db } from "./firebase.js";

export interface LimitConfig { windowMs: number; max: number }
export const DEFAULT_LIMITS = {
  api: { windowMs: 60_000, max: 300 },          // per signed-in user
  upload: { windowMs: 10 * 60_000, max: 60 },   // per user, upload starts
  inviteCreate: { windowMs: 3_600_000, max: 20 },
  inviteClaim: { windowMs: 3_600_000, max: 10 }, // per user AND per IP: blunts token guessing
  login: { windowMs: 60_000, max: 10 },          // dev login only
  provision: { windowMs: 3_600_000, max: 20 },
  enquiryIp: { windowMs: 3_600_000, max: 5 },     // public enquiry form, per IP (fails closed)
  enquirySite: { windowMs: 3_600_000, max: 100 }, // public enquiry form, per site (distributed spam)
  reviewExchange: { windowMs: 60_000, max: 30 }, // one-time review codes, per IP (fails closed)
  public: { windowMs: 60_000, max: 240 },        // public published-content reads, per IP (fails closed)
} satisfies Record<string, LimitConfig>;
export type LimitName = keyof typeof DEFAULT_LIMITS;
export type Limits = Record<LimitName, LimitConfig>;

/**
 * Firestore-backed fixed window (Cloud Run instances are stateless, so memory counters would not
 * see the real rate). Security-sensitive limiters fail CLOSED (503) if the counter store is down;
 * the general API limiter fails open because the API itself needs the same store anyway.
 * A transaction also fails when many requests hit one counter at once, so each instance first counts in memory:
 * what an instance lets through can never exceed the limit, whatever the store answers. The ceiling under
 * contention is therefore max × running instances.
 */
export function rateLimit(name: string, cfg: LimitConfig, key: (req: Request) => string, failOpen = false): RequestHandler {
  const local = new Map<string, { windowStart: number; count: number }>();
  const admit = (id: string): boolean => {
    const now = Date.now(), seen = local.get(id);
    if (seen && now - seen.windowStart < cfg.windowMs) return ++seen.count <= cfg.max;
    if (local.size >= 10_000) {
      for (const [k, v] of local) if (now - v.windowStart >= cfg.windowMs) local.delete(k);
      if (local.size >= 10_000) local.clear(); // bounded memory; the shared counter still applies
    }
    local.set(id, { windowStart: now, count: 1 });
    return true;
  };
  return async (req: Request, res: Response, next: NextFunction) => {
    const ref = db.doc(`rateLimits/${createHash("sha256").update(`${name}:${key(req)}`).digest("hex").slice(0, 40)}`);
    let allowed: boolean;
    try {
      allowed = admit(ref.id) && await db.runTransaction(async tx => {
        const s = await tx.get(ref), now = Date.now(), d = s.data() as { windowStart: number; count: number } | undefined;
        if (!d || now - d.windowStart >= cfg.windowMs) { tx.set(ref, { windowStart: now, count: 1 }); return true; }
        if (d.count >= cfg.max) return false;
        tx.update(ref, { count: d.count + 1 }); return true;
      });
    } catch {
      if (failOpen) return next();
      const seen = local.get(ref.id);
      if (seen) seen.count--; // the request is refused below, so it must not use up the caller's allowance
      return void res.status(503).json({ error: { code: "TEMPORARILY_UNAVAILABLE" } });
    }
    if (allowed) return next();
    await audit({ actorUid: (req as { principal?: { uid: string } }).principal?.uid ?? null, tenantId: null, action: `ratelimit.${name}`, outcome: "denied" }).catch(() => undefined);
    res.set("Retry-After", String(Math.ceil(cfg.windowMs / 1000))).status(429).json({ error: { code: "RATE_LIMITED" } });
  };
}
