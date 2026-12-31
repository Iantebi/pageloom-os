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

/* ---------- tracking. Creating a link is not delivering it: nothing here sends mail, so "sent" exists only when a person records it. ---------- */
export const SEND_CHANNELS = ["whatsapp", "email", "sms", "in_person", "other"] as const;

/** Recorded by the client entrance when a page opened from the link runs. Silent for every input, so it reveals nothing about a token. */
export async function markInvitationOpened(body: unknown): Promise<void> {
  const parsed = z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{20,100}$/) }).strict().safeParse(body);
  if (!parsed.success) return;
  const ref = db.doc(`invitations/${hashToken(parsed.data.token)}`);
  await db.runTransaction(async tx => {
    const d = (await tx.get(ref)).data();
    if (d && d.status === "pending" && !d.openedAt && Date.parse(d.expiresAt) >= Date.now()) {
      const at = new Date().toISOString();
      tx.update(ref, { openedAt: at });
      console.log(JSON.stringify({ severity: "NOTICE", event: "portal.invite_opened", tenantId: d.tenantId, at }));
    }
  });
}

export async function listInvitations(tenantId: string) {
  const docs = (await db.collection("invitations").where("tenantId", "==", tenantId).get()).docs;
  return docs.map(x => {
    const d = x.data();
    return { id: x.id, email: d.email as string, status: d.status as string, expiresAt: d.expiresAt as string, createdAt: d.createdAt as string, sentAt: d.sentAt ?? null, sentChannel: d.sentChannel ?? null, openedAt: d.openedAt ?? null, acceptedAt: d.acceptedAt ?? null };
  }).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** The person who sent the link themselves records it. The first record stands, so pressing twice changes nothing. */
export async function markInvitationSent(tenantId: string, id: string, actorUid: string, body: unknown) {
  const { channel } = z.object({ channel: z.enum(SEND_CHANNELS) }).strict().parse(body);
  if (!/^[0-9a-f]{64}$/.test(id)) throw INVALID();
  const ref = db.doc(`invitations/${id}`);
  return db.runTransaction(async tx => {
    const d = (await tx.get(ref)).data();
    if (!d || d.tenantId !== tenantId || d.status !== "pending") throw INVALID();
    if (d.sentAt) return { sentAt: d.sentAt as string, sentChannel: d.sentChannel as string };
    const sentAt = new Date().toISOString();
    tx.update(ref, { sentAt, sentChannel: channel, sentRecordedBy: actorUid });
    return { sentAt, sentChannel: channel };
  });
}
