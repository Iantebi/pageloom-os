import type { Bucket } from "@google-cloud/storage";
import { type RunManifest, withTimeout } from "./manifest.js";

export const BUCKETS = { quarantine: "pageloom-portal-pilot-quarantine", clean: "pageloom-portal-pilot-clean", published: "pageloom-portal-pilot-published" } as const;
export type BucketOf = (name: string) => Bucket;

/** Precheck / final check: no object in any bucket, counting every version. */
export async function bucketsEmptyProblems(bucketOf: BucketOf, versions = true): Promise<string[]> {
  const problems: string[] = [];
  for (const name of Object.values(BUCKETS)) { const [files] = await bucketOf(name).getFiles({ versions, maxResults: 1 }); if (files.length) problems.push(`bucket ${name} is not empty`); }
  return problems;
}

export interface ObjectCleanupReport { deleted: number; problems: string[] }

/**
 * Deletes ONLY what this run created: every object (ALL generations in the versioned buckets) under the run's own tenant
 * prefixes "livecheck-<run>-x/". Each (bucket, tenant) pair is a journaled step with a time limit, so it is idempotent and
 * resumable like the Firestore/Auth cleanup. Verification re-lists every version under the same prefixes.
 */
export async function cleanupObjects(m: RunManifest, bucketOf: BucketOf, o: { timeoutMs?: number; versions?: boolean } = {}): Promise<ObjectCleanupReport> {
  const r: ObjectCleanupReport = { deleted: 0, problems: [] }, limit = o.timeoutMs ?? 60_000, versions = o.versions ?? true;
  for (const tenant of m.tenantIds) for (const name of Object.values(BUCKETS)) {
    const id = `objects:${name}:${tenant}`;
    if (m.done.has(id)) continue;
    if (!tenant.startsWith(`${m.prefix}-`)) { r.problems.push(`${id}: tenant outside run naming`); continue; }
    try {
      await withTimeout((async () => {
        const [files] = await bucketOf(name).getFiles({ prefix: `${tenant}/`, versions, autoPaginate: true });
        for (const f of files) { await bucketOf(name).file(f.name, versions && f.metadata.generation ? { generation: f.metadata.generation } : undefined).delete({ ignoreNotFound: true }); r.deleted++; }
      })(), limit);
      m.done.add(id); m.save();
    } catch (e) { r.problems.push(`${id}: ${(e as Error).message.slice(0, 100)}`); }
  }
  try {
    await withTimeout((async () => {
      for (const tenant of m.tenantIds) for (const name of Object.values(BUCKETS)) { const [left] = await bucketOf(name).getFiles({ prefix: `${tenant}/`, versions, maxResults: 1 }); if (left.length) r.problems.push(`objects still exist under ${name}/${tenant}/`); }
    })(), limit);
  } catch (e) { r.problems.push(`object verification: ${(e as Error).message.slice(0, 100)}`); }
  return r;
}
