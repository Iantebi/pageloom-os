import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { RefusalError, assertLiveGuard } from "../live/guard.js";
import { resolveTarget } from "../live/target.js";

const dir = mkdtempSync(join(tmpdir(), "pl-target-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const API_KEY = "AIza" + "C".repeat(35);
const PROD = "pageloom-portal-prod", PILOT = "pageloom-portal-pilot";
const creds = (project: string, sa = `portal-livecheck@${project}.iam.gserviceaccount.com`, quota: string | undefined = project) => {
  const p = join(dir, `${project}-${sa.length}.json`);
  writeFileSync(p, JSON.stringify({ type: "impersonated_service_account", service_account_impersonation_url: `https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${sa}:generateAccessToken`, source_credentials: { type: "authorized_user" }, ...(quota ? { quota_project_id: quota } : {}) }));
  return p;
};
const guard = (env: NodeJS.ProcessEnv, p: string) => assertLiveGuard({ env, credentialsPath: p, apiKey: API_KEY, defaultAdcPaths: [] });
const code = (fn: () => unknown) => { try { fn(); } catch (e) { return e instanceof RefusalError ? e.code : `OTHER:${(e as Error).message}`; } return "NO_REFUSAL"; };

describe("live target (pilot or prod only)", () => {
  it("resolves per project, defaults to the pilot, and refuses anything else", () => {
    expect(resolveTarget({}).project).toBe(PILOT);
    const t = resolveTarget({ PORTAL_LIVE_PROJECT: PROD });
    expect(t).toMatchObject({ project: PROD, web: "https://pageloom-portal-prod.web.app", backupPrefix: "prod/", liveSa: "portal-livecheck@pageloom-portal-prod.iam.gserviceaccount.com" });
    expect(t.scan).toBe("https://portal-scan-528826610064.europe-west1.run.app");
    expect(resolveTarget({ PORTAL_LIVE_PILOT: PILOT }).backupPrefix).toBe("");
    for (const bad of ["pageloom-os-production", "demo-x", "", "pageloom-portal-backup"]) expect(() => resolveTarget({ PORTAL_LIVE_PROJECT: bad })).toThrow();
    expect(() => resolveTarget({ PORTAL_LIVE_PROJECT: PROD, PORTAL_LIVE_PILOT: PILOT })).toThrow();
  });
  it("the guard accepts the exact prod identity and refuses every mix-up", () => {
    const ok = creds(PROD);
    expect(guard({ PORTAL_LIVE_PROJECT: PROD }, ok)).toMatchObject({ credentialsPath: ok });
    expect(guard({ PORTAL_LIVE_PROJECT: PROD, GCLOUD_PROJECT: PROD }, ok)).toMatchObject({ credentialsPath: ok });
    expect(code(() => guard({}, ok))).toBe("LIVE_SWITCH");                                                       // no explicit switch
    expect(code(() => guard({ PORTAL_LIVE_PROJECT: "pageloom-os-production" }, ok))).toBe("LIVE_SWITCH");
    expect(code(() => guard({ PORTAL_LIVE_PROJECT: PROD, GCLOUD_PROJECT: PILOT }, ok))).toBe("PROJECT_MISMATCH");
    expect(code(() => guard({ PORTAL_LIVE_PROJECT: PROD }, creds(PROD, `portal-livecheck@${PILOT}.iam.gserviceaccount.com`)))).toBe("CREDENTIALS_WRONG_ACCOUNT"); // pilot credentials against prod
    expect(code(() => guard({ PORTAL_LIVE_PILOT: PILOT }, creds(PROD)))).toBe("CREDENTIALS_WRONG_ACCOUNT");     // prod credentials against pilot
    expect(code(() => guard({ PORTAL_LIVE_PROJECT: PROD }, creds(PROD, undefined, PILOT)))).toBe("CREDENTIALS_WRONG_PROJECT");
    expect(code(() => guard({ PORTAL_LIVE_PROJECT: PROD, FIRESTORE_EMULATOR_HOST: "127.0.0.1:8180" }, ok))).toBe("EMULATOR_ENV");
  });
});
