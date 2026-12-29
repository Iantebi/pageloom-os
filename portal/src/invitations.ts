import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { db } from "./firebase.js";
import { ContentError } from "./content.js";

export const INVITE_TTL_MS = 7 * 24 * 3600 * 1000;
export const MAX_INVITE_DAYS = 30;
const hashToken = (t: string) => createHash("sha256").update(t).digest("hex");
const emailSchema = z.string().email().max(254).transform(s => s.toLowerCase());
const INVALID = () => new ContentError(400, "INVALID_INVITATION", "Invitation is not valid"); // one answer for every failure: no oracle

/**
 * Personal invitation. Only the SHA-256 of the token is stored (the doc id); the raw token exists once,
 * in the return value, to be emailed to the invitee. A DB leak therefore does not yield usable invitations.
 */
export async function createInvitation(tenantId: string, actorUid: string, body: unknown) {
  const { email, ttlDays } = z.object({ email: emailSchema, ttlDays: z.number().int().min(1).max(MAX_INVITE_DAYS).optional() }).strict().parse(body);
  const tenant = await db.doc(`tenants/${tenantId}`).get();
  if (!tenant.exists || tenant.data()!.status !== "active") throw new ContentError(409, "TENANT_NOT_ACTIVE", "Tenant is not active");
  const token = randomBytes(32).toString("base64url"), expiresAt = new Date(Date.now() + (ttlDays ? ttlDays * 24 * 3600 * 1000 : INVITE_TTL_MS)).toISOString(); // default 7 days; an owner/admin may ask for up to 30
  await db.doc(`invitations/${hashToken(token)}`).create({ tenantId, email, role: "client", status: "pending", createdBy: actorUid, createdAt: new Date().toISOString(), expiresAt });
  return { token, expiresAt };
}

/**
 * Turns a verified-email user into a CLIENT of exactly one tenant. Single use, expiring, bound to the
 * invited email. Never changes an existing membership (no role change / tenant hop via invitation).
 */
export async function claimInvitation(identity: { uid: string; email: string; emailVerified: boolean }, body: unknown) {
  const parsed = z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{20,100}$/) }).strict().safeParse(body);
  if (!parsed.success || !identity.emailVerified || !identity.email) throw INVALID();
  const invRef = db.doc(`invitations/${hashToken(parsed.data.token)}`), memberRef = db.doc(`members/${identity.uid}`);
  return db.runTransaction(async tx => {
    const [inv, member] = await Promise.all([tx.get(invRef), tx.get(memberRef)]);
    const d = inv.data();
    // Replay of a claim whose answer was lost: the SAME account (uid + e-mail) redeeming the SAME invitation, with the membership it created still
    // matching. Nothing is written; anything else (other account, other e-mail, changed membership, expired/unknown/pending-for-someone-else) stays refused.
    const m = member.data() as { role?: string; tenantIds?: string[] } | undefined;
    if (d && d.status === "accepted" && d.acceptedBy === identity.uid && d.email === identity.email && m?.role === "client" && m.tenantIds?.length === 1 && m.tenantIds[0] === d.tenantId) return { tenantId: d.tenantId as string };
    if (!d || d.status !== "pending" || Date.parse(d.expiresAt) < Date.now() || d.email !== identity.email || member.exists) throw INVALID();
    tx.update(invRef, { status: "accepted", acceptedBy: identity.uid, acceptedAt: new Date().toISOString() });
    tx.create(memberRef, { role: "client", tenantIds: [d.tenantId] });
    return { tenantId: d.tenantId as string };
  });
}
