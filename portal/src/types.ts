export type Role = "owner" | "admin" | "client";

/** members/{uid} - written only by server code. Never taken from a request body. */
export interface Member {
  role: Role;
  disabled?: boolean;
  /** client: exactly one tenant. admin: assigned tenants. owner: ignored (all tenants). */
  tenantIds: string[];
  /** admin only; client capabilities are per-tenant flags on the tenant doc. */
  adminPermissions?: { createTenants?: boolean; publish?: boolean };
}

export type FieldType = "text" | "link" | "image";
type Bi = { he: string; en: string };
/** `label`/`help`/`group` are display-only text for the client panel; `previewRole` says where the value shows in the page preview. All optional: older sites keep working. */
export interface FieldDef { type: FieldType; maxLength: number; required?: boolean; clientEditable: boolean; label?: Bi; help?: Bi; group?: Bi; previewRole?: string }
export type Schema = Record<string, FieldDef>;

export type Action =
  | "enquiries.read" | "content.read" | "content.edit" | "content.publish" | "content.restore"
  | "audit.read" | "tenant.freeze" | "tenant.phase" | "tenant.create" | "invite.create" | "backup.run" | "backup.restore" | "accounts.backup" | "accounts.restore"
  | "enquiries.handle" | "enquiries.delete" | "enquiries.export" | "enquiries.retention" | "members.manage" | "members.request_erasure" | "members.erase"
  | "feedback.read" | "feedback.write" | "feedback.submit" | "feedback.approve" | "feedback.open" | "feedback.admin";

/** mfaOk: false when policy demands a second factor for this role and the token lacks one. */
export interface Principal { uid: string; role: Role; member: Member; mfaOk: boolean }
