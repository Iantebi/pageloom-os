import type { Action, Member, Principal } from "./types.js";
import { db } from "./firebase.js";

/**
 * The ONE authorization decision point. Deny by default: any (role, action) not listed is refused.
 * Tenant scope is always checked against the server-side membership, never against a client claim.
 */
const ROLE_ACTIONS: Record<Member["role"], ReadonlySet<Action>> = {
  owner: new Set<Action>(["enquiries.read", "enquiries.handle", "enquiries.delete", "enquiries.export", "enquiries.retention", "members.manage", "members.request_erasure", "members.erase", "content.read", "content.edit", "content.publish", "content.restore", "audit.read", "tenant.freeze", "tenant.phase", "tenant.create", "invite.create", "backup.run", "backup.restore", "accounts.backup", "accounts.restore", "feedback.read", "feedback.open", "feedback.admin"]),
  admin: new Set<Action>(["enquiries.read", "enquiries.handle", "enquiries.delete", "enquiries.export", "members.manage", "members.request_erasure", "content.read", "content.edit", "content.publish", "content.restore", "audit.read", "tenant.freeze", "invite.create", "feedback.read", "feedback.open", "feedback.admin"]),
  // Feedback: only the client writes, submits and approves (staff never author or approve on the client's behalf).
  client: new Set<Action>(["enquiries.read", "enquiries.handle", "members.request_erasure", "content.read", "content.edit", "content.publish", "content.restore", "feedback.read", "feedback.write", "feedback.submit", "feedback.approve"]),
};

export function hasTenantAccess(member: Member, tenantId: string): boolean {
  if (member.role === "owner") return true;
  return member.tenantIds.includes(tenantId);
}

export type Decision = { ok: true } | { ok: false; status: 403 | 404; code: string };

export async function authorize(principal: Principal, action: Action, tenantId: string | null): Promise<Decision> {
  const { member } = principal;
  if (member.disabled) return { ok: false, status: 403, code: "ACCOUNT_DISABLED" };
  if (!principal.mfaOk) return { ok: false, status: 403, code: "MFA_REQUIRED" };
  if (!ROLE_ACTIONS[member.role].has(action)) return { ok: false, status: 403, code: "FORBIDDEN" };
  if (action === "tenant.create" || action === "accounts.backup" || action === "accounts.restore") return { ok: true }; // owner only (role table); not tenant-scoped
  if (!tenantId) return { ok: false, status: 404, code: "NOT_FOUND" };
  // 404 (not 403) for tenants the caller is not assigned to: do not confirm another tenant exists.
  if (!hasTenantAccess(member, tenantId)) return { ok: false, status: 404, code: "NOT_FOUND" };
  // Restoring a backup must also work when the tenant's data is gone completely (that is the case backups exist for). Owner only (role table);
  // the backup is looked up under this tenant's own prefix and restoreTenant refuses reserved ids such as "_accounts".
  if (action === "backup.restore") return { ok: true };
  const tenant = await db.doc(`tenants/${tenantId}`).get();
  if (!tenant.exists) return { ok: false, status: 404, code: "NOT_FOUND" };
  const data = tenant.data()!;
  // A tenant still being provisioned (isolation self-check not yet passed) is invisible to everyone but the owner.
  if (data.status === "provisioning" && member.role !== "owner") return { ok: false, status: 404, code: "NOT_FOUND" };
  // Pre-launch tenants: the client gets the website REVIEW only (Feedback). Content management opens only after the owner switches the tenant to "live".
  if (member.role === "client" && data.phase === "prelaunch" && (action === "content.read" || action === "content.edit" || action === "content.publish" || action === "content.restore")) return { ok: false, status: 403, code: "PRELAUNCH_REVIEW_ONLY" };
  const mutating = action === "content.edit" || action === "content.publish" || action === "content.restore";
  // Per-tenant kill switch: freezes a client's edits without touching other tenants.
  if (mutating && member.role === "client" && data.editingDisabled === true) return { ok: false, status: 403, code: "EDITING_DISABLED" };
  if (action === "content.publish" && member.role === "admin" && member.adminPermissions?.publish === false) return { ok: false, status: 403, code: "FORBIDDEN" };
  return { ok: true };
}
