import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { RefusalError } from "../live/guard.js";
import { RunManifest, assertNoUnfinishedRuns, cleanupRun, loadForResume } from "../live/manifest.js";
import { auth, db, resetAll } from "./helpers.js";

const root = fileURLToPath(new URL("../", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "pl-journal-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const exists = {
  user: (uid: string) => auth.getUser(uid).then(() => true, () => false),
  doc: async (p: string) => (await db.doc(p).get()).exists,
};

/** Creates the data of a run exactly like the live run does: journal first, then the cloud, recording as it goes. */
async function makeRun(runId: string) {
  const m = new RunManifest(runId, join(dir, `${runId}.json`)); m.save();
  const uids: string[] = [];
  for (const tag of ["owner", "admin", "ca", "cb", "cc"]) {
    const email = m.emailFor(tag); m.expectEmail(email);
    const u = await auth.createUser({ email, password: "Dummy-pass-123!" }); m.trackUser(u.uid, email); uids.push(u.uid);
    await db.doc(`members/${u.uid}`).set({ role: "client", tenantIds: [] });
  }
  for (const tag of ["a", "b", "c"]) { const id = m.tenantFor(tag); m.trackTenant(id); await db.doc(`tenants/${id}`).set({ name: "x" }); await db.doc(`tenants/${id}/sites/main`).set({ x: 1 }); }
  await db.doc(`auditLog/audit-${runId}`).set({ actorUid: uids[0], tenantId: m.tenantFor("a"), action: "x", outcome: "allowed", at: new Date().toISOString() });
  await db.doc(`rateLimits/rl-${runId}`).set({ windowStart: Date.now(), count: 1 });
  return { m, uids };
}

describe("cleanup of demo data can be RESUMED after a failure (emulator)", () => {
  let sentinelUid = "", other: Awaited<ReturnType<typeof makeRun>>, main: Awaited<ReturnType<typeof makeRun>>;
  beforeAll(async () => {
    await resetAll();
    await db.doc("tenants/sentinel-tenant").set({ name: "pre-existing" });
    sentinelUid = (await auth.createUser({ email: "sentinel@example.test", password: "Dummy-pass-123!" })).uid;
    await db.doc(`members/${sentinelUid}`).set({ role: "client", tenantIds: [] });
    other = await makeRun("bbbbbb2222"); // a different run: must never be touched by the other run's cleanup
    main = await makeRun("aaaaaa1111");
  });

  it("a throwing step and a HANGING step are reported (nothing silent), the rest still completes, and the journal says 'partial'", async () => {
    const failTenant = `tenant:${main.m.tenantFor("b")}`, hangMember = `member:${main.uids[2]}`;
    const r = await cleanupRun(main.m, auth, db, { requireEmptyDb: false, timeoutMs: 400, hooks: { beforeStep: async id => { if (id === failTenant) throw new Error("injected failure"); if (id === hangMember) await new Promise(() => { /* never settles */ }); } } });
    expect(r.problems.some(p => p.startsWith(`${failTenant}: injected failure`))).toBe(true);
    expect(r.problems.some(p => p.startsWith(`${hangMember}: timeout after 400 ms`))).toBe(true);
    expect(r.stepsFailed).toBe(2); expect(main.m.status).toBe("partial");
    expect(JSON.parse(readFileSync(join(dir, "aaaaaa1111.json"), "utf8")).status).toBe("partial");
    // the failed items are still there; everything else was cleaned despite the failures
    expect(await exists.doc(`tenants/${main.m.tenantFor("b")}/sites/main`)).toBe(true);
    expect(await exists.doc(`members/${main.uids[2]}`)).toBe(true);
    expect(await exists.doc(`tenants/${main.m.tenantFor("a")}/sites/main`)).toBe(false);
    expect(await exists.user(main.uids[0]!)).toBe(false);
    expect(main.m.done.has(`tenant:${main.m.tenantFor("a")}`)).toBe(true); expect(main.m.done.has(failTenant)).toBe(false);
  });

  it("RESUME from the journal finishes the job, skips steps already done, and marks the run 'cleaned'", async () => {
    const m = await loadForResume("aaaaaa1111", dir, auth, db);
    expect(m.status).toBe("partial"); expect(m.done.has(`tenant:${m.tenantFor("a")}`)).toBe(true);
    const doneBefore = m.done.size;
    const r = await cleanupRun(m, auth, db, { requireEmptyDb: false });
    expect(r.problems).toEqual([]); expect(m.status).toBe("cleaned");
    expect(JSON.parse(readFileSync(join(dir, "aaaaaa1111.json"), "utf8")).status).toBe("cleaned");
    expect(m.done.size).toBeGreaterThan(doneBefore);
    for (const uid of main.uids) expect(await exists.user(uid)).toBe(false);
    for (const tag of ["a", "b", "c"]) expect(await exists.doc(`tenants/${m.tenantFor(tag)}/sites/main`)).toBe(false);
    expect(await exists.doc("auditLog/audit-aaaaaa1111")).toBe(false);
    // untouched: the other run and the pre-existing data
    for (const uid of other.uids) expect(await exists.user(uid)).toBe(true);
    expect(await exists.doc(`tenants/${other.m.tenantFor("a")}/sites/main`)).toBe(true);
    expect(await exists.doc("auditLog/audit-bbbbbb2222")).toBe(true);
    expect(await exists.doc("tenants/sentinel-tenant")).toBe(true);
    expect(await exists.user(sentinelUid)).toBe(true);
  });

  it("re-running a finished cleanup is harmless (idempotent)", async () => {
    const m = await loadForResume("aaaaaa1111", dir, auth, db);
    const r = await cleanupRun(m, auth, db, { requireEmptyDb: false });
    expect(r.problems).toEqual([]); expect(r.deletedUsers).toBe(0); expect(r.deletedTenants).toBe(0); expect(m.status).toBe("cleaned");
  });

  it("a crash between 'create user' and 'record user' (and a phantom tenant) is still found and removed on resume, by the run's exact names only", async () => {
    const m = new RunManifest("dddddd4444", join(dir, "dddddd4444.json")); m.save();
    const email = m.emailFor("ca"); m.expectEmail(email); // journaled BEFORE creation
    const u = await auth.createUser({ email, password: "Dummy-pass-123!" }); // ... crash here: trackUser never happened
    await db.doc(`members/${u.uid}`).set({ role: "client", tenantIds: [] });
    await db.doc(`tenants/${m.tenantFor("a")}/sites/main`).set({ x: 1 }); // phantom: sub-document only, never tracked
    const resumed = await loadForResume("dddddd4444", dir, auth, db);
    const r = await cleanupRun(resumed, auth, db, { requireEmptyDb: false });
    expect(r.problems).toEqual([]); expect(await exists.user(u.uid)).toBe(false); expect(await exists.doc(`members/${u.uid}`)).toBe(false);
    expect(await exists.doc(`tenants/${m.tenantFor("a")}/sites/main`)).toBe(false);
    expect(await exists.user(sentinelUid)).toBe(true); expect(await exists.doc("tenants/sentinel-tenant")).toBe(true);
  });

  it("a NEW run refuses to start while any journal is not 'cleaned'", async () => {
    const guardDir = mkdtempSync(join(tmpdir(), "pl-journal2-"));
    try {
      expect(() => assertNoUnfinishedRuns(join(guardDir, "does-not-exist"))).not.toThrow();
      expect(() => assertNoUnfinishedRuns(guardDir)).not.toThrow();
      const m = new RunManifest("eeeeee5555", join(guardDir, "eeeeee5555.json")); m.save(); // status: running (a run that never finished)
      let err: unknown; try { assertNoUnfinishedRuns(guardDir); } catch (e) { err = e; }
      expect(err).toBeInstanceOf(RefusalError); expect((err as RefusalError).code).toBe("UNFINISHED_RUN"); expect((err as RefusalError).message).toContain("eeeeee5555");
      m.status = "cleaned"; m.save();
      expect(() => assertNoUnfinishedRuns(guardDir)).not.toThrow();
    } finally { rmSync(guardDir, { recursive: true, force: true }); }
  });

  it("the journal contains no secrets: only run id, example.test emails, ids and progress", () => {
    const text = readFileSync(join(dir, "bbbbbb2222.json"), "utf8"), j = JSON.parse(text);
    expect(Object.keys(j).sort()).toEqual(["done", "expectedEmails", "runId", "startedAt", "status", "tenants", "users"]);
    expect(text).not.toMatch(/password|token|secret|apiKey|Dummy-pass/i);
    for (const e of j.expectedEmails) expect(e).toMatch(/^livecheck-bbbbbb2222-[a-z]+@example\.test$/);
  });
});

describe("the process can no longer end silently (child processes)", () => {
  const tsx = join(root, "node_modules", "tsx", "dist", "cli.mjs");
  const run = (script: string) => spawnSync(process.execPath, [tsx, join(root, "test", "support", script)], { cwd: root, encoding: "utf8", timeout: 60_000 });
  it("an operation that never settles ends with a loud error and exit code 4, not a silent 0", () => {
    const r = run("hang-idle.ts");
    expect(r.status).toBe(4); expect(r.stderr).toContain("WITHOUT finishing");
  });
  it("a hang while something keeps the process alive is ended by the watchdog (exit code 5)", () => {
    const r = run("hang-handle.ts");
    expect(r.status).toBe(5); expect(r.stderr).toContain("watchdog fired");
  });
  it("a run that finishes normally exits 0 with nothing on stderr", () => {
    const r = run("finish-ok.ts");
    expect(r.status).toBe(0); expect(r.stderr).toBe("");
  });
  it("the journal directory used by default is git-ignored", () => {
    expect(readFileSync(join(root, ".gitignore"), "utf8")).toContain(".live-runs");
    expect(existsSync(join(root, "live", "completion.ts"))).toBe(true);
  });
});
