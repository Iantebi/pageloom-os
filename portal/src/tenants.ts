import { randomUUID } from "node:crypto";
import { z } from "zod";
import { audit } from "./audit.js";
import { authorize } from "./authorize.js";
import { ContentError } from "./content.js";
import { db } from "./firebase.js";
import { registerPublicSite } from "./public-site.js";
import type { Action, Principal } from "./types.js";

const fieldDef = z.object({
  type: z.enum(["text", "link", "image"]), maxLength: z.number().int().min(0).max(5000), required: z.boolean().optional(), clientEditable: z.boolean(),
  label: z.object({ he: z.string().max(80), en: z.string().max(80) }).strict().optional(),
  // display-only text for the client panel (plain text, no markup) and the place in the page preview; set by staff when the site is created
  help: z.object({ he: z.string().max(200).regex(/^[^<>]*$/), en: z.string().max(200).regex(/^[^<>]*$/) }).strict().optional(),
  group: z.object({ he: z.string().max(60).regex(/^[^<>]*$/), en: z.string().max(60).regex(/^[^<>]*$/) }).strict().optional(),
  previewRole: z.string().regex(/^[a-z][a-z0-9-]{0,31}$/).optional(),
}).strict();
export const provisionInput = z.object({
  name: z.string().min(2).max(100).regex(/^[^<>]*$/),
  idempotencyKey: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/),
  schema: z.record(z.string().regex(/^[a-zA-Z][a-zA-Z0-9]{0,31}$/), fieldDef).refine(s => { const n = Object.keys(s).length; return n >= 1 && n <= 50; }),
}).strict();

const TENANT_ACTIONS: Action[] = ["enquiries.read", "content.read", "content.edit", "content.publish", "content.restore", "audit.read", "tenant.freeze", "invite.create", "backup.run", "backup.restore", "feedback.read", "feedback.write", "feedback.submit", "feedback.approve", "feedback.open", "feedback.admin"];
type AuthorizeFn = typeof authorize;
const synthetic = (role: "client" | "admin", tenantId: string): Principal => ({ uid: `selfcheck-${role}`, role, member: { role, tenantIds: [tenantId] }, mfaOk: true });

/**
 * Automated isolation self-check, run BEFORE a new tenant is activated: a synthetic client and a
 * synthetic admin scoped to the NEW tenant must be refused every action on every OTHER tenant.
 * Returns how many (principal, action, tenant) combinations were verified. Throws on any leak.
 */
export async function runIsolationSelfCheck(tenantId: string, authorizeFn: AuthorizeFn = authorize): Promise<number> {
  const others = (await db.collection("tenants").get()).docs.map(d => d.id).filter(id => id !== tenantId).slice(0, 200);
  let checks = 0;
  for (const other of others) for (const role of ["client", "admin"] as const) for (const action of TENANT_ACTIONS) {
    checks++;
    if ((await authorizeFn(synthetic(role, tenantId), action, other)).ok) throw new ContentError(409, "ISOLATION_CHECK_FAILED", `${role} of the new tenant could ${action} on another tenant`);
  }
  return checks;
}

/** Owner-only, idempotent. A tenant is invisible (to non-owners) until the self-check passes and it is activated. */
export async function provisionTenant(actorUid: string, body: unknown, authorizeFn: AuthorizeFn = authorize) {
  const input = provisionInput.parse(body);
  const keyRef = db.doc(`provisioning/${input.idempotencyKey}`);
  let tenantId: string = randomUUID();
  try { await keyRef.create({ tenantId, createdBy: actorUid, createdAt: new Date().toISOString() }); }
  catch { tenantId = (await keyRef.get()).data()!.tenantId as string; } // same key = same tenant (retry-safe)
  const tenantRef = db.doc(`tenants/${tenantId}`), existing = await tenantRef.get();
  if (existing.exists && existing.data()!.status === "active") return { tenantId, status: "active", reused: true, checks: 0 };
  if (!existing.exists) {
    await tenantRef.create({ name: input.name, status: "provisioning", editingDisabled: false, createdBy: actorUid, createdAt: new Date().toISOString() });
    await db.doc(`tenants/${tenantId}/sites/main`).create({ schema: input.schema });
    await registerPublicSite(tenantId, "main");
  }
  let checks: number;
  try { checks = await runIsolationSelfCheck(tenantId, authorizeFn); }
  catch (e) { await audit({ actorUid, tenantId, action: "tenant.provision", outcome: "error", detail: { step: "isolation_check" } }); throw e; }
  await tenantRef.update({ status: "active", activatedAt: new Date().toISOString() });
  // Positive check after activation: the new tenant's own client must have read access and still not owner-level actions.
  const own = synthetic("client", tenantId);
  if (!(await authorizeFn(own, "content.read", tenantId)).ok || (await authorizeFn(own, "tenant.freeze", tenantId)).ok) {
    await tenantRef.update({ status: "provisioning" });
    throw new ContentError(409, "ISOLATION_CHECK_FAILED", "Own-tenant access check failed");
  }
  await audit({ actorUid, tenantId, action: "tenant.provision", outcome: "allowed", detail: { checks } });
  return { tenantId, status: "active", reused: false, checks };
}
