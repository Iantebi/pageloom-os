import type { Auth } from "firebase-admin/auth";
import type { Firestore } from "firebase-admin/firestore";

/**
 * Everything the run creates is recorded here, and cleanup deletes ONLY what is recorded (plus the audit and
 * rate-limit documents the run's own API calls produced, found by run-window + manifest ids). Names carry a
 * per-run prefix, and every delete re-checks it, so nothing that already existed can be touched.
 */
export class RunManifest {
  readonly uids = new Map<string, string>(); // uid -> email
  readonly tenantIds = new Set<string>();
  /** emails registered BEFORE the user is created, so a crash between createUser and trackUser cannot leak an account */
  readonly expectedEmails = new Set<string>();
  startedAt = new Date();
  constructor(readonly runId: string) {
    if (!/^[a-z0-9]{6,16}$/.test(runId)) throw new Error("invalid run id");
  }
  get prefix() { return `livecheck-${this.runId}`; }
  emailFor(tag: string) { return `${this.prefix}-${tag}@example.test`; }
  tenantFor(tag: string) { return `${this.prefix}-${tag}`; }
  expectEmail(email: string) {
    if (!email.startsWith(`${this.prefix}-`) || !email.endsWith("@example.test")) throw new Error("refusing an email outside this run's naming");
    this.expectedEmails.add(email);
  }
  trackUser(uid: string, email: string) {
    if (!email.startsWith(`${this.prefix}-`) || !email.endsWith("@example.test")) throw new Error("refusing to track a user outside this run's naming");
    this.uids.set(uid, email);
  }
  trackTenant(id: string) {
    if (!id.startsWith(`${this.prefix}-`)) throw new Error("refusing to track a tenant outside this run's naming");
    this.tenantIds.add(id);
  }
}

export async function assertDbEmpty(db: Firestore): Promise<void> {
  const cols = await db.listCollections();
  if (cols.length) throw new Error(`database is not empty (${cols.length} top-level collection(s)): refusing to start`);
}

export interface CleanupReport { deletedUsers: number; skippedUsers: number; deletedTenants: number; deletedMembers: number; deletedAudit: number; deletedRateLimits: number; problems: string[] }

export async function cleanupRun(m: RunManifest, auth: Auth, db: Firestore, o: { requireEmptyDb: boolean }): Promise<CleanupReport> {
  const r: CleanupReport = { deletedUsers: 0, skippedUsers: 0, deletedTenants: 0, deletedMembers: 0, deletedAudit: 0, deletedRateLimits: 0, problems: [] };
  for (const id of m.tenantIds) {
    if (!id.startsWith(`${m.prefix}-`)) { r.problems.push("tenant outside run naming skipped"); continue; }
    await db.recursiveDelete(db.doc(`tenants/${id}`)); r.deletedTenants++;
  }
  for (const uid of m.uids.keys()) { await db.doc(`members/${uid}`).delete(); r.deletedMembers++; }
  // audit entries produced by this run's own requests
  const audit = await db.collection("auditLog").where("at", ">=", m.startedAt.toISOString()).get();
  for (const d of audit.docs) { const x = d.data(); if (m.uids.has(String(x.actorUid)) || m.tenantIds.has(String(x.tenantId))) { await d.ref.delete(); r.deletedAudit++; } }
  // rate-limit counters created/reset during the run window
  const rl = await db.collection("rateLimits").where("windowStart", ">=", m.startedAt.getTime()).get();
  for (const d of rl.docs) { await d.ref.delete(); r.deletedRateLimits++; }
  for (const [uid, email] of m.uids) {
    try {
      const u = await auth.getUser(uid);
      if (u.email !== email) { r.skippedUsers++; r.problems.push("user email changed: skipped"); continue; }
      await auth.deleteUser(uid); r.deletedUsers++;
    } catch (e) { if ((e as { code?: string }).code !== "auth/user-not-found") r.problems.push(`user cleanup: ${(e as Error).message.slice(0, 80)}`); }
  }
  // users that were created but never tracked (crash window): found by their exact, run-specific email only
  for (const email of m.expectedEmails) {
    const u = await auth.getUserByEmail(email).catch(() => null);
    if (u && !m.uids.has(u.uid)) { await db.doc(`members/${u.uid}`).delete(); await auth.deleteUser(u.uid); r.deletedUsers++; }
  }
  // verification
  for (const uid of m.uids.keys()) if (await auth.getUser(uid).then(() => true, () => false)) r.problems.push("a run user still exists");
  for (const id of m.tenantIds) if ((await db.doc(`tenants/${id}`).get()).exists) r.problems.push("a run tenant still exists");
  if (o.requireEmptyDb) { const cols = await db.listCollections(); if (cols.length) r.problems.push(`database not empty after cleanup: ${cols.map(c => c.id).join(",")}`); }
  return r;
}

/**
 * Rebuilds a manifest for an INTERRUPTED run, strictly from that run's own naming (livecheck-<runId>-*): the five
 * known user emails and three known tenant ids. Nothing else can be selected. The cleanup time window starts one
 * minute before the earliest user this run created.
 */
export async function reconstructManifest(runId: string, auth: Auth, db: Firestore): Promise<RunManifest> {
  const m = new RunManifest(runId);
  let earliest = Infinity;
  for (const tag of ["owner", "admin", "ca", "cb", "cc"]) {
    const email = m.emailFor(tag); m.expectEmail(email);
    const u = await auth.getUserByEmail(email).catch(() => null);
    if (u) { m.trackUser(u.uid, email); earliest = Math.min(earliest, Date.parse(u.metadata.creationTime)); }
  }
  for (const tag of ["a", "b", "c"]) {
    const id = m.tenantFor(tag), ref = db.doc(`tenants/${id}`);
    // a tenant counts if its document exists OR any sub-collection exists under it (a crash can leave a "phantom" parent)
    if ((await ref.get()).exists || (await ref.listCollections()).length > 0) m.trackTenant(id);
  }
  if (Number.isFinite(earliest)) m.startedAt = new Date(earliest - 60_000);
  return m;
}
