import { db } from "./firebase.js";

export interface AuditEvent {
  actorUid: string | null;
  tenantId: string | null;
  action: string;
  outcome: "allowed" | "denied" | "error";
  detail?: Record<string, string | number | boolean | null>;
}

/**
 * Append-only: the only writer is this function (create, never update/delete). Prototype stores
 * it in Firestore; production design moves it to a retention-locked Cloud Logging bucket.
 * Never pass secrets/tokens/content bodies in `detail` - ids and counts only.
 */
export async function audit(event: AuditEvent): Promise<void> {
  await db.collection("auditLog").add({ ...event, at: new Date().toISOString() });
}
