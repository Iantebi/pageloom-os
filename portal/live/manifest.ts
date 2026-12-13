import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Auth } from "firebase-admin/auth";
import type { Firestore } from "firebase-admin/firestore";
import { RefusalError } from "./guard.js";
import { PROD } from "../src/server-config.js";
import { TARGET } from "./target.js";

/**
 * Everything the run creates is recorded here AND journaled to disk BEFORE it is written to the cloud, and cleanup
 * deletes ONLY what is recorded (plus the audit and rate-limit documents the run's own API calls produced, found by
 * run-window + manifest ids). Names carry a per-run prefix, and every delete re-checks it, so nothing that already
 * existed can be touched. The journal holds no secrets (run id, example.test emails, uids, tenant ids, progress).
 */
export type RunStatus = "running" | "cleaned" | "partial";

export class RunManifest {
  readonly uids = new Map<string, string>(); // uid -> email
  readonly tenantIds = new Set<string>();
  /** emails registered BEFORE the user is created, so a crash between createUser and trackUser cannot leak an account */
  readonly expectedEmails = new Set<string>();
  /** cleanup steps that completed (used to resume after a failure) */
  readonly done = new Set<string>();
  startedAt = new Date();
  status: RunStatus = "running";
  constructor(readonly runId: string, public journalPath?: string) {
    if (!/^[a-z0-9]{6,16}$/.test(runId)) throw new Error("invalid run id");
  }
  get prefix() { return `livecheck-${this.runId}`; }
  emailFor(tag: string) { return `${this.prefix}-${tag}@example.test`; }
  tenantFor(tag: string) { return `${this.prefix}-${tag}`; }

  /** Atomic write (temp file + rename): a crash can never leave a half-written journal. */
  save() {
    if (!this.journalPath) return;
    const j = { runId: this.runId, startedAt: this.startedAt.toISOString(), status: this.status, expectedEmails: [...this.expectedEmails], users: [...this.uids], tenants: [...this.tenantIds], done: [...this.done] };
    const tmp = `${this.journalPath}.tmp`; writeFileSync(tmp, JSON.stringify(j, null, 1)); renameSync(tmp, this.journalPath);
  }
  static load(path: string): RunManifest {
    const j = JSON.parse(readFileSync(path, "utf8")) as { runId: string; startedAt: string; status: RunStatus; expectedEmails: string[]; users: [string, string][]; tenants: string[]; done: string[] };
    const m = new RunManifest(j.runId, path);
    m.startedAt = new Date(j.startedAt); m.status = j.status;
    for (const e of j.expectedEmails) m.expectEmail(e);
    for (const [uid, email] of j.users) m.trackUser(uid, email);
    for (const t of j.tenants) m.trackTenant(t);
    for (const d of j.done) m.done.add(d);
    return m;
  }
  expectEmail(email: string) {
    if (!email.startsWith(`${this.prefix}-`) || !email.endsWith("@example.test")) throw new Error("refusing an email outside this run's naming");
    this.expectedEmails.add(email); this.save();
  }
  trackUser(uid: string, email: string) {
    if (!email.startsWith(`${this.prefix}-`) || !email.endsWith("@example.test")) throw new Error("refusing to track a user outside this run's naming");
    this.uids.set(uid, email); this.save();
  }
  trackTenant(id: string) {
    if (!id.startsWith(`${this.prefix}-`)) throw new Error("refusing to track a tenant outside this run's naming");
    this.tenantIds.add(id); this.save();
  }
}

export const DEFAULT_JOURNAL_DIR = join(import.meta.dirname, "..", ".live-runs");

/** A new run must not start while a previous one was not cleaned up: finish (resume) that cleanup first. */
export function assertNoUnfinishedRuns(dir: string): void {
  if (!existsSync(dir)) return;
  const open: string[] = [];
  for (const f of readdirSync(dir).filter(n => n.endsWith(".json"))) {
    try { const j = JSON.parse(readFileSync(join(dir, f), "utf8")) as { runId?: string; status?: string }; if (j.status !== "cleaned") open.push(`${j.runId ?? f} (${j.status ?? "unknown"})`); }
    catch { open.push(`${f} (unreadable)`); }
  }
  if (open.length) throw new RefusalError("UNFINISHED_RUN", `a previous run was not cleaned up: ${open.join(", ")}. Resume with: --resume-cleanup <runId>`);
}

/**
 * Top-level collections that are NOT leftovers. Pilot: none (it must be completely empty). Production keeps exactly its permanent
 * baseline: the single owner membership (role owner, no tenants), the audit entry of its creation, and expired rate-limit counters.
 * Anything else (a client, a tenant, a second member, other audit entries) still counts as "not empty".
 */
export async function unexpectedCollections(db: Firestore): Promise<string[]> {
  const cols = await db.listCollections();
  if (TARGET.project !== PROD) return cols.map(c => c.id);
  const out: string[] = [];
  for (const c of cols) {
    const docs = await c.limit(50).get();
    if (c.id === "rateLimits") continue;
    if (c.id === "members" && docs.size === 1 && docs.docs[0]!.data().role === "owner" && (docs.docs[0]!.data().tenantIds as unknown[]).length === 0) continue;
    if (c.id === "auditLog" && docs.docs.every(d => d.data().action === "owner.create")) continue;
    out.push(c.id);
  }
  return out;
}

export async function assertDbEmpty(db: Firestore): Promise<void> {
  const cols = await unexpectedCollections(db);
  if (cols.length) throw new Error(`database is not empty (${cols.length} unexpected top-level collection(s): ${cols.join(",")}): refusing to start`);
}

export interface CleanupReport { deletedUsers: number; skippedUsers: number; deletedTenants: number; deletedMembers: number; deletedAudit: number; deletedRateLimits: number; problems: string[]; stepsDone: number; stepsFailed: number }
export interface CleanupOptions {
  requireEmptyDb: boolean;
  /** per-step time limit; a step that exceeds it is recorded as failed and the cleanup moves on (default 30 s) */
  timeoutMs?: number;
  /** TEST-ONLY fault injection: runs inside each step, before the real work */
  hooks?: { beforeStep?: (id: string) => Promise<void> };
}

export function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let t: NodeJS.Timeout;
  return Promise.race([p, new Promise<never>((_, reject) => { t = setTimeout(() => reject(new Error(`timeout after ${ms} ms`)), ms); })]).finally(() => clearTimeout(t));
}

/**
 * Idempotent and RESUMABLE. Each deletion is a step; a step that fails or times out is recorded and the cleanup CONTINUES
 * with the others (best effort), then reports honestly. Completed steps are journaled so a re-run skips them, and every step
 * is safe to repeat. The status becomes "cleaned" only if nothing is left; otherwise "partial" and the run can be resumed.
 */
export async function cleanupRun(m: RunManifest, auth: Auth, db: Firestore, o: CleanupOptions): Promise<CleanupReport> {
  const r: CleanupReport = { deletedUsers: 0, skippedUsers: 0, deletedTenants: 0, deletedMembers: 0, deletedAudit: 0, deletedRateLimits: 0, problems: [], stepsDone: 0, stepsFailed: 0 };
  const limit = o.timeoutMs ?? 30_000;
  const step = async (id: string, fn: () => Promise<void>, skipIfDone = true) => {
    if (skipIfDone && m.done.has(id)) return;
    try {
      await withTimeout((async () => { await o.hooks?.beforeStep?.(id); await fn(); })(), limit);
      m.done.add(id); m.save(); r.stepsDone++;
    } catch (e) { r.stepsFailed++; r.problems.push(`${id}: ${(e as Error).message.slice(0, 100)}`); }
  };

  for (const id of m.tenantIds) await step(`tenant:${id}`, async () => {
    if (!id.startsWith(`${m.prefix}-`)) throw new Error("tenant outside run naming");
    // public id mappings of this run's tenants (publicSites/{publicId}), found by their exact tenantId
    for (const d of (await db.collection("publicSites").where("tenantId", "==", id).get()).docs) await d.ref.delete();
    await db.recursiveDelete(db.doc(`tenants/${id}`)); r.deletedTenants++;
  });
  for (const uid of m.uids.keys()) await step(`member:${uid}`, async () => { await db.doc(`members/${uid}`).delete(); r.deletedMembers++; });
  // audit entries and rate-limit counters produced by this run's own requests (re-queried every time: a retry may find more)
  await step("audit", async () => {
    const audit = await db.collection("auditLog").where("at", ">=", m.startedAt.toISOString()).get();
    for (const d of audit.docs) { const x = d.data(); if (m.uids.has(String(x.actorUid)) || m.tenantIds.has(String(x.tenantId))) { await d.ref.delete(); r.deletedAudit++; } }
  }, false);
  await step("ratelimits", async () => {
    const rl = await db.collection("rateLimits").where("windowStart", ">=", m.startedAt.getTime()).get();
    for (const d of rl.docs) { await d.ref.delete(); r.deletedRateLimits++; }
  }, false);
  for (const [uid, email] of m.uids) await step(`user:${uid}`, async () => {
    const u = await auth.getUser(uid).catch((e: { code?: string }) => { if (e.code === "auth/user-not-found") return null; throw e; });
    if (!u) return;
    if (u.email !== email) { r.skippedUsers++; throw new Error("user email changed: skipped"); }
    await auth.deleteUser(uid); r.deletedUsers++;
  });
  // users created but never recorded (crash window): found by their exact, run-specific email only
  for (const email of m.expectedEmails) await step(`sweep:${email}`, async () => {
    const u = await auth.getUserByEmail(email).catch(() => null);
    if (u && !m.uids.has(u.uid)) { await db.doc(`members/${u.uid}`).delete(); await auth.deleteUser(u.uid); r.deletedUsers++; }
  }, false);

  // verification: runs every time and never trusts the journal
  try {
    await withTimeout((async () => {
      for (const uid of m.uids.keys()) if (await auth.getUser(uid).then(() => true, () => false)) r.problems.push("a run user still exists");
      for (const id of m.tenantIds) { const ref = db.doc(`tenants/${id}`); if ((await ref.get()).exists || (await ref.listCollections()).length > 0) r.problems.push("a run tenant still exists"); }
      if (o.requireEmptyDb) { const cols = await unexpectedCollections(db); if (cols.length) r.problems.push(`database not empty after cleanup: ${cols.join(",")}`); }
    })(), limit);
  } catch (e) { r.problems.push(`verification: ${(e as Error).message.slice(0, 100)}`); }

  m.status = r.problems.length ? "partial" : "cleaned"; m.save();
  return r;
}

/**
 * Rebuilds a manifest for an INTERRUPTED run, strictly from that run's own naming (livecheck-<runId>-*): the five
 * known user emails and three known tenant ids. Nothing else can be selected. The cleanup time window starts one
 * minute before the earliest user this run created.
 */
export async function reconstructManifest(runId: string, auth: Auth, db: Firestore, into?: RunManifest): Promise<RunManifest> {
  const m = into ?? new RunManifest(runId);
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
  if (!into && Number.isFinite(earliest)) m.startedAt = new Date(earliest - 60_000);
  return m;
}

/** Resume = the journal (if present) UNION what the run's naming still finds in the cloud. */
export async function loadForResume(runId: string, journalDir: string, auth: Auth, db: Firestore): Promise<RunManifest> {
  const path = join(journalDir, `${runId}.json`);
  if (existsSync(path)) { const m = RunManifest.load(path); m.status = "partial"; return reconstructManifest(runId, auth, db, m); }
  mkdirSync(journalDir, { recursive: true });
  const m = await reconstructManifest(runId, auth, db); m.journalPath = path; m.save(); return m;
}
