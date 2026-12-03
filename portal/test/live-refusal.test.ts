import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { LIVE_SA, PILOT_PROJECT } from "../live/guard.js";

/**
 * Runs the REAL live/run.ts in a child process with every network connection blocked and recorded. For each refusal:
 * exit code 2, a REFUSED [CODE] message, and ZERO connection attempts (nothing touched the network, let alone the cloud).
 */
const root = fileURLToPath(new URL("../", import.meta.url));
const tsx = join(root, "node_modules", "tsx", "dist", "cli.mjs"), preload = join(root, "test", "support", "block-network.cjs");
const tmp = mkdtempSync(join(tmpdir(), "pl-refusal-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
const API_KEY = "AIza" + "C".repeat(35);
const good = { type: "impersonated_service_account", service_account_impersonation_url: `https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${LIVE_SA}:generateAccessToken`, source_credentials: { type: "authorized_user", client_id: "x", client_secret: "y", refresh_token: "z" } };
const write = (name: string, c: unknown) => { const p = join(tmp, name); writeFileSync(p, JSON.stringify(c)); return p; };

function runScript(args: string[], envOverride: Record<string, string | undefined> = {}) {
  const netLog = join(tmp, `net-${Math.random().toString(36).slice(2)}.log`);
  const env: Record<string, string | undefined> = { ...process.env, NODE_OPTIONS: `--require "${preload.split("\\").join("/")}"`, BLOCK_NET_LOG: netLog, PORTAL_LIVE_PILOT: PILOT_PROJECT, APPDATA: tmp, HOME: tmp, USERPROFILE: tmp,
    FIRESTORE_EMULATOR_HOST: undefined, FIREBASE_AUTH_EMULATOR_HOST: undefined, FIREBASE_STORAGE_EMULATOR_HOST: undefined, STORAGE_EMULATOR_HOST: undefined, GCLOUD_PROJECT: undefined, GOOGLE_CLOUD_PROJECT: undefined, GOOGLE_APPLICATION_CREDENTIALS: undefined, ...envOverride };
  for (const k of Object.keys(env)) if (env[k] === undefined) delete env[k];
  const r = spawnSync(process.execPath, [tsx, join(root, "live", "run.ts"), ...args], { cwd: root, env: env as NodeJS.ProcessEnv, encoding: "utf8", timeout: 60_000 });
  const attempts = existsSync(netLog) ? readFileSync(netLog, "utf8").split("\n").filter(Boolean) : [];
  return { code: r.status, out: `${r.stdout}\n${r.stderr}`, attempts };
}

describe("live/run.ts refuses before any network use", () => {
  const cases: [string, string[], Record<string, string | undefined>, string][] = [
    ["credentials path not given", ["--api-key", API_KEY], {}, "CREDENTIALS_MISSING"],
    ["credentials file does not exist", ["--credentials", join(tmp, "missing.json"), "--api-key", API_KEY], {}, "CREDENTIALS_NOT_FOUND"],
    ["credentials are the owner's own login (wrong type)", ["--credentials", write("user.json", { type: "authorized_user", client_id: "x", client_secret: "y", refresh_token: "z" }), "--api-key", API_KEY], {}, "CREDENTIALS_WRONG_TYPE"],
    ["credentials impersonate a different account", ["--credentials", write("other.json", { ...good, service_account_impersonation_url: "https://x/serviceAccounts/other@elsewhere.iam.gserviceaccount.com:generateAccessToken" }), "--api-key", API_KEY], {}, "CREDENTIALS_WRONG_ACCOUNT"],
    ["credentials are a service-account key file", ["--credentials", write("key.json", { type: "service_account", client_email: LIVE_SA, private_key: "x" }), "--api-key", API_KEY], {}, "CREDENTIALS_IS_KEY_FILE"],
    ["live switch missing", ["--credentials", write("ok1.json", good), "--api-key", API_KEY], { PORTAL_LIVE_PILOT: undefined }, "LIVE_SWITCH"],
    ["emulator variable present", ["--credentials", write("ok2.json", good), "--api-key", API_KEY], { FIRESTORE_EMULATOR_HOST: "127.0.0.1:8180" }, "EMULATOR_ENV"],
    ["storage emulator variable present", ["--credentials", write("ok2b.json", good), "--api-key", API_KEY], { FIREBASE_STORAGE_EMULATOR_HOST: "127.0.0.1:9299" }, "EMULATOR_ENV"],
    ["another project configured", ["--credentials", write("ok3.json", good), "--api-key", API_KEY], { GCLOUD_PROJECT: "pageloom-os-production" }, "PROJECT_MISMATCH"],
    ["api key missing", ["--credentials", write("ok4.json", good)], {}, "API_KEY_MISSING"],
  ];
  it.each(cases)("%s", (_name, args, env, expected) => {
    const r = runScript(args, env);
    expect(r.code).toBe(2);
    expect(r.out).toContain(`REFUSED [${expected}]`);
    expect(r.out).not.toContain("[guard]    OK");
    expect(r.attempts).toEqual([]); // not a single connection attempt
  });
  it("refuses the user's normal application-default credentials location", () => {
    mkdirSync(join(tmp, "gcloud"), { recursive: true });
    const p = join(tmp, "gcloud", "application_default_credentials.json"); writeFileSync(p, JSON.stringify(good));
    const r = runScript(["--credentials", p, "--api-key", API_KEY]);
    expect(r.code).toBe(2); expect(r.out).toContain("REFUSED [CREDENTIALS_IS_DEFAULT_ADC]"); expect(r.attempts).toEqual([]);
  });
  it("with a well-formed file the FIRST and only network target is Google's token service: no Firestore/Auth host is contacted before identity is proven", () => {
    const r = runScript(["--credentials", write("wellformed.json", good), "--api-key", API_KEY]);
    expect(r.out).toContain("[guard]    OK");
    expect(r.out).not.toContain("[identity] OK");
    expect(r.out).not.toContain("[precheck]");
    expect(r.code).not.toBe(0);
    for (const host of r.attempts) expect(["oauth2.googleapis.com", "iamcredentials.googleapis.com", "sts.googleapis.com"]).toContain(host);
    expect(r.attempts.some(h => /firestore|identitytoolkit|securetoken/.test(h))).toBe(false);
  });
});
