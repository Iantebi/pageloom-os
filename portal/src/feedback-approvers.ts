import { z } from "zod";
import { audit } from "./audit.js";
import { ContentError } from "./content.js";
import { auth, db } from "./firebase.js";
import type { Principal } from "./types.js";

/**
 * Who may give the final approval of a site (decided 2026-12-13): only client users the OWNER has designated for that tenant, at most two.
 * With nobody designated, nobody can approve. Staff never approve. The list lives on the tenant document (`feedbackApprovers`, uids) and
 * is only ever written here, by the owner, after checking that each uid is an enabled client member of exactly this tenant.
 */
export const MAX_APPROVERS = 2;
const setInput = z.object({ uids: z.array(z.string().min(1).max(128)).max(MAX_APPROVERS) }).strict();

export const approverUids = (tenant: FirebaseFirestore.DocumentData | undefined): string[] =>
  Array.isArray(tenant?.feedbackApprovers) ? tenant!.feedbackApprovers.filter((u: unknown): u is string => typeof u === "string") : [];

/** Email and display name as they are right now (Auth is the source of truth); missing or unreadable accounts give nulls. */
export async function identityOf(uid: string): Promise<{ email: string | null; name: string | null }> {
  try { const u = await auth.getUser(uid); return { email: u.email ?? null, name: u.displayName ?? null }; } catch { return { email: null, name: null }; }
}

/** Staff view: the tenant's enabled client users and who is designated. */
export async function listApprovers(t: string) {
  const designated = approverUids((await db.doc(`tenants/${t}`).get()).data());
  const members = (await db.collection("members").where("tenantIds", "array-contains", t).get()).docs
    .filter(d => d.data().role === "client" && !d.data().disabled).slice(0, 50);
  const candidates = [];
  for (const m of members) candidates.push({ uid: m.id, ...(await identityOf(m.id)), approver: designated.includes(m.id) });
  return { max: MAX_APPROVERS, approvers: designated, candidates };
}

/** Owner only (checked by the caller's role and again here). Replaces the whole list; an empty list removes the approvers. */
export async function setApprovers(t: string, body: unknown, p: Principal) {
  if (p.role !== "owner") throw new ContentError(403, "FORBIDDEN", "Only the owner can designate approvers");
  const { uids } = setInput.parse(body);
  if (new Set(uids).size !== uids.length) throw new ContentError(400, "INVALID_APPROVER", "Each approver may be listed once");
  for (const uid of uids) {
    const m = (await db.doc(`members/${uid}`).get()).data();
    if (!m || m.role !== "client" || m.disabled || !Array.isArray(m.tenantIds) || !m.tenantIds.includes(t)) throw new ContentError(400, "INVALID_APPROVER", "An approver must be an enabled client user of this tenant");
  }
  await db.doc(`tenants/${t}`).update({ feedbackApprovers: uids });
  await audit({ actorUid: p.uid, tenantId: t, action: "feedback.approvers_set", outcome: "allowed", detail: { count: uids.length } });
  return { approvers: uids };
}
