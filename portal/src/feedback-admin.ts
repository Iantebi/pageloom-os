import { authorize } from "./authorize.js";
import { ContentError } from "./content.js";
import { db } from "./firebase.js";
import { APPROVAL_STATEMENTS, FEEDBACK_LIMITS, approvalDigest, hashItems } from "./feedback.js";
import type { Principal } from "./types.js";

const base = (t: string, s: string) => `tenants/${t}/feedback/${s}`;

/**
 * The documented record of the whole review: every round, every item with its location and attachments, the staff's handling of it,
 * and the final approval. Hashes are RECOMPUTED here from the stored items, so `itemsUnchanged` / `digestValid` prove the record was
 * not altered after submit / after approval. Attachments are listed by id and scan status only (the bytes stay behind the API).
 */
export async function exportFeedback(t: string, s: string) {
  const fb = (await db.doc(base(t, s)).get()).data();
  if (!fb) throw new ContentError(404, "NOT_FOUND", "No feedback for this site");
  const roundDocs = (await db.collection(`${base(t, s)}/rounds`).orderBy("number").get()).docs;
  const rounds: (Record<string, unknown> & { number: number; itemsHash: string | null; itemsUnchanged: boolean | null })[] = [];
  for (const rd of roundDocs) {
    const r = rd.data();
    const itemDocs = (await rd.ref.collection("items").orderBy("number").get()).docs;
    const items = [];
    for (const d of itemDocs) {
      const it = d.data(), attachments = [];
      for (const a of (it.attachments ?? []) as string[]) { const meta = (await db.doc(`tenants/${t}/assets/${a}`).get()).data(); attachments.push({ assetId: a, status: meta?.status ?? "missing", purgedAt: meta?.purgedAt ?? null, purgedReason: meta?.purgedReason ?? null }); }
      items.push({ id: d.id, number: it.number, type: it.type, locator: it.locator, comment: it.comment, replacementText: it.replacementText ?? null, attachments, revision: it.revision, createdAt: it.createdAt, updatedAt: it.updatedAt ?? null, adminStatus: it.adminStatus, adminNote: it.adminNote ?? null, statusAt: it.statusAt ?? null });
    }
    const locked = r.status !== "open";
    rounds.push({
      number: r.number, status: r.status, siteVersion: r.siteVersion, scopeNote: r.scopeNote ?? null, openedAt: r.openedAt, submittedAt: r.submittedAt ?? null, submittedBy: r.submittedBy ?? null,
      completedAt: r.completedAt ?? null, completedBy: r.completedBy ?? null, itemsHash: r.itemsHash ?? null,
      itemsUnchanged: locked ? hashItems(itemDocs) === r.itemsHash : null, // null: still open, nothing to prove yet
      items,
    });
  }
  const ap = (await db.doc(`${base(t, s)}/approval/final`).get()).data();
  let approval = null;
  if (ap) {
    const record = ap.rounds as { number: number; itemsHash: string }[];
    const digest = approvalDigest(t, s, record, ap.statementVersion);
    approval = {
      approvedBy: ap.approvedBy, approverName: ap.approverName ?? null, approverEmail: ap.approverEmail ?? null, role: ap.role, approvedAt: ap.approvedAt, statementVersion: ap.statementVersion, statement: ap.statementText ?? (APPROVAL_STATEMENTS as Record<string, unknown>)[ap.statementVersion] ?? null, siteVersion: ap.siteVersion ?? null, revisionHistory: ap.revisionHistory ?? null,
      digest: ap.digest, digestValid: digest === ap.digest,
      roundsUnchangedSinceApproval: record.every(x => rounds.find(r => r.number === x.number)?.itemsHash === x.itemsHash && rounds.find(r => r.number === x.number)?.itemsUnchanged === true),
    };
  }
  const pa = (await db.doc(`${base(t, s)}/approval/publish`).get()).data();
  const publishAuthorization = pa ? { authorizedBy: pa.authorizedBy, authorizerName: pa.authorizerName ?? null, authorizerEmail: pa.authorizerEmail ?? null, authorizedAt: pa.authorizedAt, statementVersion: pa.statementVersion, statement: pa.statementText ?? null, siteVersion: pa.siteVersion ?? null, approvalDigest: pa.approvalDigest, matchesApproval: !!ap && pa.approvalDigest === ap.digest } : null;
  return { format: "pageloom-feedback-record/1", exportedAt: new Date().toISOString(), tenantId: t, siteId: s, maxRounds: fb.maxRounds ?? FEEDBACK_LIMITS.maxRounds, rounds, approval, publishAuthorization };
}

/** Staff dashboard: every site the caller may administer, with the state of its rounds. Each tenant goes through authorize(); others are simply absent. */
export async function feedbackOverview(p: Principal) {
  const tenantIds = p.role === "owner" ? (await db.collection("tenants").get()).docs.map(d => d.id) : p.member.tenantIds;
  const out = [];
  for (const t of tenantIds) {
    if (!(await authorize(p, "feedback.admin", t)).ok) continue;
    const tenant = (await db.doc(`tenants/${t}`).get()).data();
    for (const site of (await db.collection(`tenants/${t}/sites`).get()).docs) {
      const fb = (await db.doc(base(t, site.id)).get()).data();
      if (!fb) continue;
      const rounds = (await db.collection(`${base(t, site.id)}/rounds`).orderBy("number").get()).docs.map(d => d.data());
      const approved = (await db.doc(`${base(t, site.id)}/approval/final`).get()).exists;
      const last = rounds.at(-1);
      const items = last ? (await db.collection(`${base(t, site.id)}/rounds/${last.number}/items`).get()).docs.map(d => d.data()) : [];
      const resolved = items.filter(i => i.adminStatus === "done" || i.adminStatus === "out_of_scope").length;
      // "needs PageLoom": the latest round is waiting for staff (submitted, or in progress); everything else is waiting for the client or finished
      const attention = approved ? "approved" : last?.status === "submitted" || last?.status === "in_progress" ? "needs_pageloom" : last?.status === "open" ? "client_working" : last?.status === "completed" ? (rounds.length >= (fb.maxRounds ?? 2) ? "awaiting_approval" : "awaiting_next_round") : "none";
      out.push({ tenantId: t, tenantName: String(tenant?.name ?? t), siteId: site.id, attention, approved, roundsOpened: rounds.length, maxRounds: fb.maxRounds ?? FEEDBACK_LIMITS.maxRounds, latest: last ? { number: last.number, status: last.status, submittedAt: last.submittedAt ?? null, items: items.length, resolved } : null });
    }
  }
  const order: Record<string, number> = { needs_pageloom: 0, awaiting_approval: 1, client_working: 2, awaiting_next_round: 3, approved: 4, none: 5 };
  return out.sort((a, b) => (order[a.attention] ?? 9) - (order[b.attention] ?? 9) || a.tenantName.localeCompare(b.tenantName));
}
