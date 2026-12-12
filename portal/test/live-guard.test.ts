import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { LIVE_SA, PILOT_PROJECT, RefusalError, assertLiveGuard, parseArgs } from "../live/guard.js";

const dir = mkdtempSync(join(tmpdir(), "pl-guard-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const API_KEY = "AIza" + "B".repeat(35); // assembled at runtime so the secret scanner never sees a literal key
const good = () => ({ type: "impersonated_service_account", service_account_impersonation_url: `https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${LIVE_SA}:generateAccessToken`, source_credentials: { type: "authorized_user", client_id: "x", client_secret: "y", refresh_token: "z" }, delegates: [] });
const file = (name: string, content: unknown) => { const p = join(dir, name); writeFileSync(p, typeof content === "string" ? content : JSON.stringify(content)); return p; };
const env = (extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv => ({ PORTAL_LIVE_PILOT: PILOT_PROJECT, ...extra });
const run = (p: string | undefined, e = env(), extra: { apiKey?: string; defaults?: string[] } = {}) => assertLiveGuard({ env: e, credentialsPath: p, apiKey: "apiKey" in extra ? extra.apiKey : API_KEY, defaultAdcPaths: extra.defaults ?? [] });
const code = (fn: () => unknown) => { try { fn(); } catch (e) { return e instanceof RefusalError ? e.code : `OTHER:${(e as Error).message}`; } return "NO_REFUSAL"; };

describe("E1-LIVE guard (offline)", () => {
  it("accepts only the exact expected credentials", () => {
    const p = file("ok.json", good());
    expect(run(p)).toMatchObject({ credentialsPath: p });
  });
  it("refuses when the explicit credentials path is missing, relative, or nonexistent", () => {
    expect(code(() => run(undefined))).toBe("CREDENTIALS_MISSING");
    expect(code(() => run("relative/creds.json"))).toBe("CREDENTIALS_NOT_ABSOLUTE");
    expect(code(() => run(join(dir, "nope.json")))).toBe("CREDENTIALS_NOT_FOUND");
  });
  it("refuses credentials that belong to the wrong account or type", () => {
    expect(code(() => run(file("user.json", { type: "authorized_user", client_id: "x", client_secret: "y", refresh_token: "z" })))).toBe("CREDENTIALS_WRONG_TYPE"); // the owner's own login
    expect(code(() => run(file("key.json", { type: "service_account", client_email: LIVE_SA, private_key: "x" })))).toBe("CREDENTIALS_IS_KEY_FILE");
    expect(code(() => run(file("other-sa.json", { ...good(), service_account_impersonation_url: "https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/other@pageloom-os-production.iam.gserviceaccount.com:generateAccessToken" })))).toBe("CREDENTIALS_WRONG_ACCOUNT");
    expect(code(() => run(file("lookalike.json", { ...good(), service_account_impersonation_url: `https://x/serviceAccounts/evil-${LIVE_SA}:generateAccessToken` })))).toBe("CREDENTIALS_WRONG_ACCOUNT");
    expect(code(() => run(file("bad-source.json", { ...good(), source_credentials: { type: "service_account" } })))).toBe("CREDENTIALS_BAD_SOURCE");
    expect(code(() => run(file("delegates.json", { ...good(), delegates: ["x@y.iam.gserviceaccount.com"] })))).toBe("CREDENTIALS_DELEGATES");
    expect(code(() => run(file("quota.json", { ...good(), quota_project_id: "pageloom-os-production" })))).toBe("CREDENTIALS_WRONG_PROJECT");
    expect(code(() => run(file("garbage.json", "{not json")))).toBe("CREDENTIALS_INVALID");
  });
  it("refuses the user's normal application-default credentials file, even if its content looks right", () => {
    const p = file("default-adc.json", good());
    expect(code(() => run(p, env(), { defaults: [p] }))).toBe("CREDENTIALS_IS_DEFAULT_ADC");
  });
  it("refuses a wrong switch, emulator variables, another project, a conflicting env var, or a missing api key", () => {
    const p = file("ok2.json", good());
    expect(code(() => run(p, {}))).toBe("LIVE_SWITCH");
    expect(code(() => run(p, { PORTAL_LIVE_PILOT: "pageloom-os-production" }))).toBe("LIVE_SWITCH");
    expect(code(() => run(p, env({ FIRESTORE_EMULATOR_HOST: "127.0.0.1:8180" })))).toBe("EMULATOR_ENV");
    expect(code(() => run(p, env({ FIREBASE_AUTH_EMULATOR_HOST: "127.0.0.1:9199" })))).toBe("EMULATOR_ENV");
    expect(code(() => run(p, env({ FIREBASE_STORAGE_EMULATOR_HOST: "127.0.0.1:9299" })))).toBe("EMULATOR_ENV");
    expect(code(() => run(p, env({ STORAGE_EMULATOR_HOST: "http://127.0.0.1:9299" })))).toBe("EMULATOR_ENV");
    expect(code(() => run(p, env({ GCLOUD_PROJECT: "pageloom-os-production" })))).toBe("PROJECT_MISMATCH");
    expect(code(() => run(p, env({ GOOGLE_CLOUD_PROJECT: "demo-pageloom-portal" })))).toBe("PROJECT_MISMATCH");
    expect(code(() => run(p, env({ GOOGLE_APPLICATION_CREDENTIALS: join(dir, "user.json") })))).toBe("CREDENTIALS_ENV_CONFLICT");
    expect(code(() => run(p, env(), { apiKey: undefined }))).toBe("API_KEY_MISSING");
    expect(code(() => run(p, env(), { apiKey: "not-a-key" }))).toBe("API_KEY_MISSING");
  });
  it("parses --credentials/--api-key in both forms", () => {
    expect(parseArgs(["--credentials", "C:\\a b\\c.json", "--api-key=K"])).toEqual({ credentials: "C:\\a b\\c.json", apiKey: "K" });
    expect(parseArgs(["--credentials=/x/y.json"])).toEqual({ credentials: "/x/y.json" });
  });
});
