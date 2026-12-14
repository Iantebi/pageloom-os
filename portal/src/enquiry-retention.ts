import { db } from "./firebase.js";

const DAY = 24 * 3600 * 1000;
export interface EnquiryRetentionResult { dryRun: boolean; olderThanDays: number; handledOnly: boolean; at: string; count: number; perTenant: { tenantId: string; count: number }[] }

/**
 * Manual, owner-run enquiry retention. There is NO built-in period: the caller must pass `olderThanDays` (the owner decides it).
 * Dry run is the default and only counts; deleting needs an explicit dryRun:false. By default only enquiries already marked handled
 * are eligible (`handledOnly`), counted from the last handling activity (`handledAt`, else creation), so an unanswered enquiry is never removed by age alone. Reports counts per tenant, never content.
 * Nothing schedules this.
 */
export async function runEnquiryRetention(opts: { olderThanDays: number; dryRun?: boolean; tenantId?: string; handledOnly?: boolean; now?: Date }): Promise<EnquiryRetentionResult> {
  if (!Number.isInteger(opts.olderThanDays) || opts.olderThanDays < 30) throw new Error("olderThanDays must be an integer of at least 30");
  const dryRun = opts.dryRun ?? true, handledOnly = opts.handledOnly ?? true, now = (opts.now ?? new Date()).getTime();
  const cutoff = new Date(now - opts.olderThanDays * DAY).toISOString();
  const tenants = opts.tenantId ? [opts.tenantId] : (await db.collection("tenants").get()).docs.map(d => d.id);
  const perTenant: { tenantId: string; count: number }[] = [];
  let count = 0;
  for (const t of tenants) {
    const snap = await db.collection(`tenants/${t}/enquiries`).where("createdAt", "<", cutoff).get();
    // age counts from the last handling activity when there is one (handledAt), otherwise from creation
    const due = snap.docs.filter(d => (!handledOnly || d.data().status === "handled") && (typeof d.data().handledAt !== "string" || d.data().handledAt < cutoff));
    if (!due.length) continue;
    if (!dryRun) for (const d of due) await d.ref.delete();
    perTenant.push({ tenantId: t, count: due.length }); count += due.length;
  }
  return { dryRun, olderThanDays: opts.olderThanDays, handledOnly, at: new Date(now).toISOString(), count, perTenant };
}
