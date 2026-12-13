import { db } from "./firebase.js";
import type { ObjectStore } from "./storage.js";

/**
 * Attachment retention for the Feedback module.
 *
 * Decision (2026-12-13): attachments are kept 12 months after the final approval, then the IMAGE FILES are deleted. Reviews that never
 * reach approval lose their files 90 days after the last activity. Staff can also purge one site's files on request. What is NEVER
 * deleted: the request text, element locators, hashes, timestamps and the approval record. The approval digest is built from item
 * hashes (which contain attachment ids, not bytes), so it stays valid after a purge and the export marks each file as purged.
 *
 * This module only deletes when told to run. Nothing here schedules itself; running it on a schedule in production is a separate,
 * separately approved step.
 */
export const RETENTION = { afterApprovalDays: 365, abandonedDays: 90 } as const;
export type PurgeReason = "retention_after_approval" | "abandoned" | "client_request";
const DAY = 86_400_000;

export interface PurgeResult { tenantId: string; siteId: string; reason: PurgeReason; files: number; dryRun: boolean }

/** Delete the stored files of every feedback attachment of ONE site and mark the asset records `purged` (the records stay). */
export async function purgeSiteAttachments(store: ObjectStore, t: string, s: string, reason: PurgeReason, by: string, dryRun: boolean): Promise<PurgeResult> {
  // Single-field query only (no composite index needed); kind and status are filtered here.
  const docs = (await db.collection(`tenants/${t}/assets`).where("siteId", "==", s).get()).docs
    .filter(d => d.data().kind === "feedback" && d.data().status !== "purged");
  if (!dryRun) {
    for (const d of docs) {
      await store.delete("clean", `${t}/${d.id}.webp`);
      await store.delete("quarantine", `${t}/${d.id}`);
      await d.ref.update({ priorStatus: d.data().status, status: "purged", purgedAt: new Date().toISOString(), purgedReason: reason, purgedBy: by });
      console.log(JSON.stringify({ severity: "NOTICE", event: "feedback.attachment_purged", tenantId: t, siteId: s, assetId: d.id, reason, by }));
    }
  }
  return { tenantId: t, siteId: s, reason, files: docs.length, dryRun };
}

/** The most recent sign of life on a site's review: rounds, items and the feedback record itself. */
async function lastActivity(t: string, s: string, fb: FirebaseFirestore.DocumentData): Promise<number> {
  const stamps: unknown[] = [fb.createdAt, fb.updatedAt];
  for (const rd of (await db.collection(`tenants/${t}/feedback/${s}/rounds`).get()).docs) {
    const r = rd.data();
    stamps.push(r.openedAt, r.submittedAt, r.completedAt);
    for (const it of (await rd.ref.collection("items").get()).docs) { const i = it.data(); stamps.push(i.createdAt, i.updatedAt, i.statusAt); }
  }
  return Math.max(0, ...stamps.filter((x): x is string => typeof x === "string").map(x => Date.parse(x)).filter(Number.isFinite));
}

/**
 * Apply the policy to every site. `dryRun` (the default for callers) only reports what would be deleted.
 * Approved: due 365 days after `approvedAt`. Not approved: due 90 days after the last activity.
 */
export async function runRetention(store: ObjectStore, by: string, opts: { now?: Date; dryRun?: boolean } = {}) {
  const now = (opts.now ?? new Date()).getTime(), dryRun = opts.dryRun ?? true;
  const results: PurgeResult[] = [];
  for (const tenant of (await db.collection("tenants").get()).docs) {
    const t = tenant.id;
    for (const site of (await db.collection(`tenants/${t}/sites`).get()).docs) {
      const fb = (await db.doc(`tenants/${t}/feedback/${site.id}`).get()).data();
      if (!fb) continue;
      const approvedAt = (await db.doc(`tenants/${t}/feedback/${site.id}/approval/final`).get()).data()?.approvedAt;
      let reason: PurgeReason | null = null;
      if (typeof approvedAt === "string") {
        if (Date.parse(approvedAt) + RETENTION.afterApprovalDays * DAY <= now) reason = "retention_after_approval";
      } else {
        const last = await lastActivity(t, site.id, fb);
        if (last > 0 && last + RETENTION.abandonedDays * DAY <= now) reason = "abandoned";
      }
      if (!reason) continue;
      const r = await purgeSiteAttachments(store, t, site.id, reason, by, dryRun);
      if (r.files > 0) results.push(r);
    }
  }
  return { policy: RETENTION, dryRun, at: new Date(now).toISOString(), results };
}
