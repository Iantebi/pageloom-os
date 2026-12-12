import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { INVOKER_ROLE, hasInvoker, withInvoker } from "../live/e3-iam.js";
import { LIVE_SA, PILOT_PROJECT } from "../live/guard.js";
import { RunManifest } from "../live/manifest.js";

const dir = mkdtempSync(join(tmpdir(), "e3-live-"));
afterAll(() => { rmSync(dir, { recursive: true, force: true }); });
const ME = "serviceAccount:portal-api@pageloom-portal-pilot.iam.gserviceaccount.com", OTHER = "serviceAccount:someone@example.test";

describe("the one temporary IAM change of E3-C (pure policy edit)", () => {
  const base = { etag: "abc", version: 1, bindings: [{ role: INVOKER_ROLE, members: [ME] }, { role: "roles/run.viewer", members: ["user:x@example.test"] }] };
  it("removing then restoring returns EXACTLY the original policy; other bindings and the etag are untouched", () => {
    const off = withInvoker(base, ME, false); expect(hasInvoker(off, ME)).toBe(false);
    expect(off.bindings).toEqual([{ role: "roles/run.viewer", members: ["user:x@example.test"] }]); expect(off.etag).toBe("abc");
    expect(withInvoker(off, ME, true).bindings).toEqual([{ role: "roles/run.viewer", members: ["user:x@example.test"] }, { role: INVOKER_ROLE, members: [ME] }]);
  });
  it("only the named member is removed from a shared binding; idempotent; the input is never mutated; conditional bindings are ignored", () => {
    const shared = { bindings: [{ role: INVOKER_ROLE, members: [ME, OTHER] }] }, copy = JSON.stringify(shared);
    expect(withInvoker(shared, ME, false).bindings).toEqual([{ role: INVOKER_ROLE, members: [OTHER] }]); expect(JSON.stringify(shared)).toBe(copy);
    expect(withInvoker(shared, ME, true)).toEqual(shared); expect(withInvoker({}, ME, false)).toEqual({ bindings: [] });
    expect(hasInvoker({ bindings: [{ role: INVOKER_ROLE, members: [ME], condition: { title: "t" } }] }, ME)).toBe(false);
  });
});

describe("live/e3-run.ts refuses before any network use (same guard as the other live checks)", () => {
  const root = fileURLToPath(new URL("../", import.meta.url));
  const tsx = join(root, "node_modules", "tsx", "dist", "cli.mjs"), preload = join(root, "test", "support", "block-network.cjs");
  const API_KEY = "AIza" + "D".repeat(35);
  const good = { type: "impersonated_service_account", service_account_impersonation_url: `https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${LIVE_SA}:generateAccessToken`, source_credentials: { type: "authorized_user", client_id: "x", client_secret: "y", refresh_token: "z" } };
  const run = (args: string[], env: Record<string, string | undefined> = {}) => {
    const netLog = join(dir, `net-${Math.random().toString(36).slice(2)}.log`);
    const e: Record<string, string | undefined> = { ...process.env, NODE_OPTIONS: `--require "${preload.split("\\").join("/")}"`, BLOCK_NET_LOG: netLog, PORTAL_LIVE_PILOT: PILOT_PROJECT, APPDATA: dir, HOME: dir, USERPROFILE: dir,
      FIRESTORE_EMULATOR_HOST: undefined, FIREBASE_AUTH_EMULATOR_HOST: undefined, FIREBASE_STORAGE_EMULATOR_HOST: undefined, STORAGE_EMULATOR_HOST: undefined, GCLOUD_PROJECT: undefined, GOOGLE_CLOUD_PROJECT: undefined, GOOGLE_APPLICATION_CREDENTIALS: undefined, ...env };
    for (const k of Object.keys(e)) if (e[k] === undefined) delete e[k];
    const r = spawnSync(process.execPath, [tsx, join(root, "live", "e3-run.ts"), ...args], { cwd: root, env: e as NodeJS.ProcessEnv, encoding: "utf8", timeout: 60_000 });
    return { code: r.status, out: [r.stdout, r.stderr].join(String.fromCharCode(10)), attempts: existsSync(netLog) ? readFileSync(netLog, "utf8").split(String.fromCharCode(10)).filter(Boolean) : [] };
  };
  const write = (n: string, c: unknown) => { const p = join(dir, n); writeFileSync(p, JSON.stringify(c)); return p; };
  it.each([
    ["credentials not given", ["--api-key", API_KEY], {}, "CREDENTIALS_MISSING"],
    ["the owner's own login (wrong type)", ["--credentials", write("user.json", { type: "authorized_user", client_id: "x", client_secret: "y", refresh_token: "z" }), "--api-key", API_KEY], {}, "CREDENTIALS_WRONG_TYPE"],
    ["another project configured", ["--credentials", write("ok2.json", good), "--api-key", API_KEY], { GCLOUD_PROJECT: "pageloom-os-production" }, "PROJECT_MISMATCH"],
  ] as const)("%s", (_n, args, env, expected) => {
    const r = run([...args], { ...env });
    expect(r.code).toBe(2); expect(r.out).toContain(`REFUSED [${expected}]`); expect(r.attempts).toEqual([]);
  });
  it("an unfinished earlier run blocks a new one before any network use", () => {
    const jd = mkdtempSync(join(dir, "jd-")); const m = new RunManifest("eeeeee9003", join(jd, "eeeeee9003.json")); m.save();
    const r = run(["--credentials", write("ok3.json", good), "--api-key", API_KEY, "--journal-dir", jd]);
    expect(r.code).toBe(2); expect(r.out).toContain("REFUSED [UNFINISHED_RUN]"); expect(r.attempts).toEqual([]);
  });
});
void LIVE_SA;
