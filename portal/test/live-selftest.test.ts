import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runSelfTest } from "../live/selftest.js";
import { auth, db, resetAll } from "./helpers.js";

describe("E1-LIVE checks + cleanup, exercised against the emulator", () => {
  let sentinelUid = "";
  beforeAll(async () => {
    await resetAll();
    // data that already exists and must survive the run: a tenant, a user, a membership, an audit entry, a counter
    await db.doc("tenants/sentinel-tenant").set({ name: "pre-existing", status: "active" });
    await db.doc("tenants/sentinel-tenant/sites/main").set({ keep: true });
    const u = await auth.createUser({ email: "sentinel@example.test", password: "Dummy-pass-123!" }); sentinelUid = u.uid;
    await db.doc(`members/${sentinelUid}`).set({ role: "client", tenantIds: ["sentinel-tenant"] });
    await db.doc("auditLog/sentinel-audit").set({ actorUid: "someone-else", tenantId: "sentinel-tenant", action: "x", outcome: "allowed", at: "2000-01-01T00:00:00.000Z" });
    await db.doc("rateLimits/sentinel-limit").set({ windowStart: 1, count: 1 });
  });
  afterAll(async () => { await resetAll(); });

  it("all separation and revocation checks pass, cleanup is complete, and pre-existing data is untouched", async () => {
    const { results, cleanup, manifest } = await runSelfTest();
    const failed = results.filter(r => !r.ok);
    expect(failed, JSON.stringify(failed)).toEqual([]);
    expect(results.length).toBeGreaterThanOrEqual(6);
    expect(cleanup.problems).toEqual([]);
    expect(cleanup.deletedUsers).toBe(5); expect(cleanup.deletedTenants).toBe(3); expect(cleanup.deletedMembers).toBe(5);
    // everything the run created is gone ...
    for (const uid of manifest.uids.keys()) expect(await auth.getUser(uid).then(() => true, () => false)).toBe(false);
    for (const t of manifest.tenantIds) expect((await db.doc(`tenants/${t}`).get()).exists).toBe(false);
    const leftoverAudit = (await db.collection("auditLog").get()).docs.filter(d => d.id !== "sentinel-audit");
    expect(leftoverAudit.length).toBe(0);
    const leftoverLimits = (await db.collection("rateLimits").get()).docs.filter(d => d.id !== "sentinel-limit");
    expect(leftoverLimits.length).toBe(0);
    // ... and nothing else was touched
    expect((await db.doc("tenants/sentinel-tenant").get()).exists).toBe(true);
    expect((await db.doc("tenants/sentinel-tenant/sites/main").get()).data()).toEqual({ keep: true });
    expect((await auth.getUser(sentinelUid)).email).toBe("sentinel@example.test");
    expect((await db.doc(`members/${sentinelUid}`).get()).exists).toBe(true);
    expect((await db.doc("auditLog/sentinel-audit").get()).exists).toBe(true);
    expect((await db.doc("rateLimits/sentinel-limit").get()).exists).toBe(true);
  });

  it("cleanup-only mode removes an INTERRUPTED run's leftovers by its prefix, and nothing belonging to another run or to pre-existing data", async () => {
    const { RunManifest, cleanupRun, reconstructManifest } = await import("../live/manifest.js");
    const make = async (runId: string) => {
      const m = new RunManifest(runId); const uids: string[] = [];
      for (const tag of ["owner", "admin", "ca", "cb", "cc"]) { const email = m.emailFor(tag); const u = await auth.createUser({ email, password: "Dummy-pass-123!" }); uids.push(u.uid); await db.doc(`members/${u.uid}`).set({ role: "client", tenantIds: [] }); }
      for (const tag of ["a", "b", "c"]) await db.doc(`tenants/${m.tenantFor(tag)}/sites/main`).set({ x: 1 });
      await db.doc(`auditLog/audit-${runId}`).set({ actorUid: uids[0], tenantId: m.tenantFor("a"), action: "x", outcome: "allowed", at: new Date().toISOString() });
      return { m, uids };
    };
    const interrupted = await make("aaaaaa1111"), other = await make("bbbbbb2222"); // two runs; only the first is "interrupted"
    const rebuilt = await reconstructManifest("aaaaaa1111", auth, db);
    expect(rebuilt.uids.size).toBe(5); expect(rebuilt.tenantIds.size).toBe(3);
    const report = await cleanupRun(rebuilt, auth, db, { requireEmptyDb: false });
    expect(report.problems).toEqual([]); expect(report.deletedUsers).toBe(5); expect(report.deletedTenants).toBe(3);
    for (const uid of interrupted.uids) expect(await auth.getUser(uid).then(() => true, () => false)).toBe(false);
    expect((await db.doc("auditLog/audit-aaaaaa1111").get()).exists).toBe(false);
    // the other run, and the sentinel, are untouched
    for (const uid of other.uids) expect(await auth.getUser(uid).then(() => true, () => false)).toBe(true);
    expect((await db.doc(`tenants/${other.m.tenantFor("a")}/sites/main`).get()).exists).toBe(true);
    expect((await db.doc("auditLog/audit-bbbbbb2222").get()).exists).toBe(true);
    expect((await db.doc("tenants/sentinel-tenant").get()).exists).toBe(true);
    // an unknown run id selects nothing at all
    const none = await reconstructManifest("cccccc3333", auth, db); expect(none.uids.size).toBe(0); expect(none.tenantIds.size).toBe(0);
  });
});
