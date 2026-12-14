import { z } from "zod";
import { audit } from "./audit.js";
import { ContentError } from "./content.js";
import { auth, db } from "./firebase.js";
import type { Principal } from "./types.js";

/**
 * Client account management (all tenant-scoped; the caller is already authorized for the tenant by guarded()).
 *  - disable / enable: staff, client members of THIS tenant only. Blocks sign-in and kills sessions at once.
 *  - erasure request: the client for their own account, or staff for any client of the tenant. Records who asked and when, nothing else.
 *  - erase: owner only, only after an open request, with explicit confirmation. Removes the sign-in account, the membership and the
 *    approver designation. It deliberately KEEPS approval and publish-authorization records (they are evidence and carry the approver's
 *    name and email as they were at that moment; their digest stays valid) and the audit log (uids and ids only).
 */
const clientOf = async (t: string, uid: string) => {
  const ref = db.doc(`members/${uid}`), m = (await ref.get()).data();
  // anything that is not a client of exactly this tenant is "not found": no other tenant's or staff member's account is ever touched or confirmed
  if (!m || m.role !== "client" || !Array.isArray(m.tenantIds) || !m.tenantIds.includes(t)) throw new ContentError(404, "NOT_FOUND", "no such client account");
  return ref;
};
const disableInput = z.object({ disabled: z.boolean() }).strict();

export async function disableMember(t: string, uid: string, p: Principal, body: unknown) {
  const { disabled } = disableInput.parse(body);
  if (uid === p.uid) throw new ContentError(400, "CANNOT_DISABLE_SELF", "you cannot disable your own account");
  const ref = await clientOf(t, uid);
  await ref.update({ disabled });
  try { await auth.updateUser(uid, { disabled }); if (disabled) await auth.revokeRefreshTokens(uid); } catch { /* the member flag alone already blocks every request */ }
  await audit({ actorUid: p.uid, tenantId: t, action: disabled ? "member.disabled" : "member.enabled", outcome: "allowed", detail: { uid } });
  return { uid, disabled };
}

const requestRef = (t: string, uid: string) => db.doc(`tenants/${t}/erasureRequests/${uid}`);
export async function requestErasure(t: string, uid: string, p: Principal) {
  if (p.role === "client" && p.uid !== uid) throw new ContentError(404, "NOT_FOUND", "no such client account"); // a client can only ask for their own
  await clientOf(t, uid);
  const at = new Date().toISOString();
  try { await requestRef(t, uid).create({ uid, status: "open", requestedBy: p.uid, requestedAt: at }); }
  catch (e) { if ((e as { code?: number | string }).code === 6 || (e as { code?: string }).code === "already-exists") throw new ContentError(409, "ALREADY_REQUESTED", "an erasure request already exists"); throw e; }
  await audit({ actorUid: p.uid, tenantId: t, action: "member.erasure_requested", outcome: "allowed", detail: { uid } });
  return { uid, status: "open", requestedAt: at };
}

const eraseInput = z.object({ confirm: z.literal(true) }).strict();
export async function eraseMember(t: string, uid: string, p: Principal, body: unknown) {
  eraseInput.parse(body);
  if (uid === p.uid) throw new ContentError(400, "CANNOT_ERASE_SELF", "you cannot erase your own account");
  const ref = await clientOf(t, uid);
  const req = (await requestRef(t, uid).get()).data();
  if (!req || req.status !== "open") throw new ContentError(409, "NO_OPEN_REQUEST", "there is no open erasure request for this account");
  const tenantRef = db.doc(`tenants/${t}`), tenant = (await tenantRef.get()).data();
  const approvers = Array.isArray(tenant?.feedbackApprovers) ? (tenant!.feedbackApprovers as unknown[]).filter(u => u !== uid) : [];
  await tenantRef.update({ feedbackApprovers: approvers });
  await ref.delete();
  try { await auth.deleteUser(uid); } catch (e) { if ((e as { code?: string }).code !== "auth/user-not-found") throw e; }
  const at = new Date().toISOString();
  await requestRef(t, uid).update({ status: "erased", erasedAt: at, erasedBy: p.uid });
  await audit({ actorUid: p.uid, tenantId: t, action: "member.erased", outcome: "allowed", detail: { uid } });
  return { uid, erased: true, erasedAt: at, retained: ["approval and publish-authorization records (evidence)", "audit log (ids only)"] };
}
