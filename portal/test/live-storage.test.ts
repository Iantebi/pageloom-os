import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { getStorage } from "firebase-admin/storage";
import { afterAll, describe, expect, it } from "vitest";
import { LIVE_SA, PILOT_PROJECT } from "../live/guard.js";
import { RunManifest } from "../live/manifest.js";
import { RoutedStore } from "../live/routed-store.js";
import { BUCKETS, type BucketOf, bucketsEmptyProblems, cleanupObjects } from "../live/storage-cleanup.js";
import type { ObjectStore, Zone } from "../src/storage.js";
import "./helpers.js"; // initialises the default firebase-admin app (emulator mode)

const dir = mkdtempSync(join(tmpdir(), "pl-lstorage-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("RoutedStore: every operation goes to the identity that is ALLOWED to do it", () => {
  const mk = (who: string, log: string[]): ObjectStore => ({
    put: async (z, p) => { log.push(`${who}:put:${z}`); }, get: async (z) => { log.push(`${who}:get:${z}`); return null; }, head: async (z) => { log.push(`${who}:head:${z}`); return null; },
    delete: async (z) => { log.push(`${who}:delete:${z}`); }, list: async (z) => { log.push(`${who}:list:${z}`); return []; },
  });
  it("matches the IAM matrix of E2", async () => {
    const log: string[] = [], s = new RoutedStore(mk("api", log), mk("scan", log));
    for (const z of ["quarantine", "clean", "published"] as Zone[]) { await s.put(z, "a/b", Buffer.from("x"), "x/y"); await s.get(z, "a/b"); await s.head(z, "a/b"); await s.delete(z, "a/b"); await s.list(z, "a/"); }
    expect(log).toEqual([
      "scan:put:quarantine", "scan:get:quarantine", "scan:head:quarantine", "scan:delete:quarantine", "scan:list:quarantine", // processing identity owns quarantine
      "scan:put:clean", "api:get:clean", "api:head:clean", "scan:delete:clean", "api:list:clean",                              // scan creates in clean, api reads it
      "api:put:published", "api:get:published", "api:head:published", "api:delete:published", "api:list:published",             // api owns published
    ]);
    expect(() => s.put("backup", "a/b", Buffer.from("x"), "x/y")).toThrow(/not routed/);
  });
});

describe("object cleanup limited to the run (Storage emulator)", () => {
  const bucketOf: BucketOf = n => getStorage().bucket(n) as never;
  const save = (b: string, k: string) => bucketOf(b).file(k).save(Buffer.from("x"), { resumable: false });
  const exists = async (b: string, k: string) => (await bucketOf(b).file(k).exists())[0];
  const names = Object.values(BUCKETS);

  it("deletes everything under the run's tenant prefixes in all three buckets, nothing else, is idempotent and resumable", async () => {
    const m = new RunManifest("aaaaaa7001", join(dir, "aaaaaa7001.json")); m.save();
    const A = m.tenantFor("a"), B = m.tenantFor("b"); m.trackTenant(A); m.trackTenant(B);
    const own: [string, string][] = [], foreign: [string, string][] = [];
    for (const b of names) { for (const k of [`${A}/x1`, `${A}/main/v1.json`, `${B}/y1`]) { await save(b, k); own.push([b, k]); } for (const k of ["livecheck-zzzzzz9999-a/keep", "other-tenant/keep", `${A}x/keep`]) { await save(b, k); foreign.push([b, k]); } }
    // first attempt: one step is made to fail by a bucket that errors for one tenant prefix -> reported, others done
    const flaky: BucketOf = n => { const real = bucketOf(n); return new Proxy(real, { get: (t, p, r) => (p === "getFiles" ? async (o: { prefix?: string }, ...rest: unknown[]) => { if (n === BUCKETS.clean && o?.prefix === `${B}/`) throw new Error("injected failure"); return (t.getFiles as (...a: unknown[]) => unknown)(o, ...rest); } : Reflect.get(t, p, r)) }); };
    const r1 = await cleanupObjects(m, flaky, { versions: false });
    expect(r1.problems.some(p => p.includes(`objects:${BUCKETS.clean}:${B}`) && p.includes("injected failure"))).toBe(true);
    expect(m.done.has(`objects:${BUCKETS.quarantine}:${A}`)).toBe(true); expect(m.done.has(`objects:${BUCKETS.clean}:${B}`)).toBe(false);
    expect(await exists(BUCKETS.clean, `${B}/y1`)).toBe(true); // the failed step left its objects ...
    expect(await exists(BUCKETS.quarantine, `${A}/x1`)).toBe(false); // ... the others were cleaned
    // resume from the journal with a healthy client
    const resumed = RunManifest.load(join(dir, "aaaaaa7001.json")); expect(resumed.done.has(`objects:${BUCKETS.quarantine}:${A}`)).toBe(true);
    const r2 = await cleanupObjects(resumed, bucketOf, { versions: false }); expect(r2.problems).toEqual([]);
    for (const [b, k] of own) expect(await exists(b, k), `${b}/${k}`).toBe(false);
    for (const [b, k] of foreign) expect(await exists(b, k), `${b}/${k}`).toBe(true); // other run, other tenant, and "tenant-a" + suffix: untouched
    const r3 = await cleanupObjects(RunManifest.load(join(dir, "aaaaaa7001.json")), bucketOf, { versions: false }); expect(r3).toEqual({ deleted: 0, problems: [] }); // idempotent
    for (const [b, k] of foreign) await bucketOf(b).file(k).delete({ ignoreNotFound: true });
    expect(await bucketsEmptyProblems(bucketOf, false)).toEqual([]);
  });
  it("the emptiness check names every bucket that still holds an object", async () => {
    await save(BUCKETS.published, "someone/else"); await save(BUCKETS.quarantine, "someone/else2");
    const p = await bucketsEmptyProblems(bucketOf, false);
    expect(p.sort()).toEqual([`bucket ${BUCKETS.published} is not empty`, `bucket ${BUCKETS.quarantine} is not empty`].sort());
    for (const [b, k] of [[BUCKETS.published, "someone/else"], [BUCKETS.quarantine, "someone/else2"]]) await bucketOf(b!).file(k!).delete();
  });
});

describe("live/storage-run.ts refuses before any network use (same guard as the first live check)", () => {
  const root = fileURLToPath(new URL("../", import.meta.url));
  const tsx = join(root, "node_modules", "tsx", "dist", "cli.mjs"), preload = join(root, "test", "support", "block-network.cjs");
  const API_KEY = "AIza" + "D".repeat(35);
  const good = { type: "impersonated_service_account", service_account_impersonation_url: `https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${LIVE_SA}:generateAccessToken`, source_credentials: { type: "authorized_user", client_id: "x", client_secret: "y", refresh_token: "z" } };
  const run = (args: string[], env: Record<string, string | undefined> = {}) => {
    const netLog = join(dir, `net-${Math.random().toString(36).slice(2)}.log`);
    const e: Record<string, string | undefined> = { ...process.env, NODE_OPTIONS: `--require "${preload.split("\\").join("/")}"`, BLOCK_NET_LOG: netLog, PORTAL_LIVE_PILOT: PILOT_PROJECT, APPDATA: dir, HOME: dir, USERPROFILE: dir,
      FIRESTORE_EMULATOR_HOST: undefined, FIREBASE_AUTH_EMULATOR_HOST: undefined, FIREBASE_STORAGE_EMULATOR_HOST: undefined, STORAGE_EMULATOR_HOST: undefined, GCLOUD_PROJECT: undefined, GOOGLE_CLOUD_PROJECT: undefined, GOOGLE_APPLICATION_CREDENTIALS: undefined, ...env };
    for (const k of Object.keys(e)) if (e[k] === undefined) delete e[k];
    const r = spawnSync(process.execPath, [tsx, join(root, "live", "storage-run.ts"), ...args], { cwd: root, env: e as NodeJS.ProcessEnv, encoding: "utf8", timeout: 60_000 });
    return { code: r.status, out: `${r.stdout}\n${r.stderr}`, attempts: existsSync(netLog) ? readFileSync(netLog, "utf8").split("\n").filter(Boolean) : [] };
  };
  const write = (n: string, c: unknown) => { const p = join(dir, n); writeFileSync(p, JSON.stringify(c)); return p; };
  it.each([
    ["credentials not given", ["--api-key", API_KEY], {}, "CREDENTIALS_MISSING"],
    ["the owner's own login (wrong type)", ["--credentials", write("user.json", { type: "authorized_user", client_id: "x", client_secret: "y", refresh_token: "z" }), "--api-key", API_KEY], {}, "CREDENTIALS_WRONG_TYPE"],
    ["storage emulator variable present", ["--credentials", write("ok1.json", good), "--api-key", API_KEY], { FIREBASE_STORAGE_EMULATOR_HOST: "127.0.0.1:9299" }, "EMULATOR_ENV"],
    ["another project configured", ["--credentials", write("ok2.json", good), "--api-key", API_KEY], { GCLOUD_PROJECT: "pageloom-os-production" }, "PROJECT_MISMATCH"],
  ] as const)("%s", (_n, args, env, expected) => {
    const r = run([...args], { ...env });
    expect(r.code).toBe(2); expect(r.out).toContain(`REFUSED [${expected}]`); expect(r.attempts).toEqual([]);
  });
  it("an unfinished earlier run blocks a new one before any network use", () => {
    const jd = mkdtempSync(join(dir, "jd-")); const m = new RunManifest("eeeeee8002", join(jd, "eeeeee8002.json")); m.save(); // status: running
    const r = run(["--credentials", write("ok3.json", good), "--api-key", API_KEY, "--journal-dir", jd]);
    expect(r.code).toBe(2); expect(r.out).toContain("REFUSED [UNFINISHED_RUN]"); expect(r.out).toContain("eeeeee8002"); expect(r.attempts).toEqual([]);
  });
});
