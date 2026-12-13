import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { resolveTarget } from "./target.js";

/**
 * E1-LIVE guard. Everything in this file is OFFLINE: it runs before any network connection, before any
 * Google client is created and before firebase-admin is imported. A refusal exits the script with code 2.
 */
export const PILOT_PROJECT = "pageloom-portal-pilot";
export const LIVE_SA = `portal-livecheck@${PILOT_PROJECT}.iam.gserviceaccount.com`;

export class RefusalError extends Error {
  constructor(readonly code: string, message: string) { super(message); this.name = "RefusalError"; }
}
const refuse = (code: string, message: string): never => { throw new RefusalError(code, message); };

export interface GuardInput {
  env: NodeJS.ProcessEnv;
  credentialsPath: string | undefined;
  apiKey: string | undefined;
  /** Well-known locations of the user's NORMAL application-default credentials: never allowed here. */
  defaultAdcPaths: string[];
}
export interface GuardFs { exists(p: string): boolean; read(p: string): string }
const realFs: GuardFs = { exists: existsSync, read: p => readFileSync(p, "utf8") };

export interface Args { credentials?: string; apiKey?: string; cleanupRun?: string; resumeCleanup?: string; journalDir?: string; maxMinutes?: number; keepOnPass?: boolean }
export function parseArgs(argv: string[]): Args {
  const out: Args = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!, next = argv[i + 1];
    if (a === "--credentials" && next) { out.credentials = next; i++; }
    else if (a.startsWith("--credentials=")) out.credentials = a.slice("--credentials=".length);
    else if (a === "--api-key" && next) { out.apiKey = next; i++; }
    else if (a.startsWith("--api-key=")) out.apiKey = a.slice("--api-key=".length);
    else if (a === "--cleanup-run" && next) { out.cleanupRun = next; i++; }
    else if (a.startsWith("--cleanup-run=")) out.cleanupRun = a.slice("--cleanup-run=".length);
    else if (a === "--resume-cleanup" && next) { out.resumeCleanup = next; i++; }
    else if (a.startsWith("--resume-cleanup=")) out.resumeCleanup = a.slice("--resume-cleanup=".length);
    else if (a === "--journal-dir" && next) { out.journalDir = next; i++; }
    else if (a.startsWith("--journal-dir=")) out.journalDir = a.slice("--journal-dir=".length);
    else if (a === "--keep-on-pass") out.keepOnPass = true;
    else if (a === "--max-minutes" && next) { out.maxMinutes = Number(next); i++; }
  }
  return out;
}

export function defaultAdcPaths(env: NodeJS.ProcessEnv = process.env): string[] {
  const out: string[] = [];
  if (env.APPDATA) out.push(resolve(env.APPDATA, "gcloud", "application_default_credentials.json"));
  const home = env.HOME ?? env.USERPROFILE;
  if (home) out.push(resolve(home, ".config", "gcloud", "application_default_credentials.json"));
  return out;
}

const norm = (p: string) => resolve(p).replace(/\\/g, "/").toLowerCase();
const EMULATOR_VARS = ["FIRESTORE_EMULATOR_HOST", "FIREBASE_AUTH_EMULATOR_HOST", "FIREBASE_STORAGE_EMULATOR_HOST", "STORAGE_EMULATOR_HOST"];

/** Throws RefusalError unless EVERY condition holds. Returns the validated absolute credentials path. */
export function assertLiveGuard(i: GuardInput, fs: GuardFs = realFs): { credentialsPath: string; apiKey: string } {
  const { env } = i;
  const sw = env.PORTAL_LIVE_PROJECT ?? env.PORTAL_LIVE_PILOT;
  let T: ReturnType<typeof resolveTarget>;
  try { T = resolveTarget(env); } catch { return refuse("LIVE_SWITCH", "PORTAL_LIVE_PROJECT (or PORTAL_LIVE_PILOT) must name exactly one allowed portal project (pilot or prod), and both must agree if both are set"); }
  if (!sw || sw !== T.project) refuse("LIVE_SWITCH", "the explicit live switch is missing");
  for (const v of EMULATOR_VARS) if (env[v]) refuse("EMULATOR_ENV", `${v} is set: live mode never runs next to an emulator`);
  for (const v of ["GCLOUD_PROJECT", "GOOGLE_CLOUD_PROJECT"]) if (env[v] && env[v] !== T.project) refuse("PROJECT_MISMATCH", `${v} points to a different project`);

  const p = i.credentialsPath;
  if (!p) return refuse("CREDENTIALS_MISSING", "pass the isolated credentials file explicitly: --credentials <absolute path>");
  if (!isAbsolute(p)) refuse("CREDENTIALS_NOT_ABSOLUTE", "the credentials path must be absolute");
  if (!fs.exists(p)) refuse("CREDENTIALS_NOT_FOUND", "the credentials file does not exist");
  if (i.defaultAdcPaths.some(d => norm(d) === norm(p))) refuse("CREDENTIALS_IS_DEFAULT_ADC", "refusing the normal application-default credentials: use the isolated file created for this check");
  if (env.GOOGLE_APPLICATION_CREDENTIALS && norm(env.GOOGLE_APPLICATION_CREDENTIALS) !== norm(p)) refuse("CREDENTIALS_ENV_CONFLICT", "GOOGLE_APPLICATION_CREDENTIALS points to a different file");

  let j: Record<string, unknown>;
  try { j = JSON.parse(fs.read(p)) as Record<string, unknown>; } catch { return refuse("CREDENTIALS_INVALID", "the credentials file is not valid JSON"); }
  if (j.type === "service_account") refuse("CREDENTIALS_IS_KEY_FILE", "service-account key files are not allowed: use impersonation, never a key");
  if (j.type !== "impersonated_service_account") refuse("CREDENTIALS_WRONG_TYPE", `credentials type must be impersonated_service_account (got "${String(j.type)}")`);
  const url = String(j.service_account_impersonation_url ?? "");
  if (!url.endsWith(`/serviceAccounts/${T.liveSa}:generateAccessToken`)) refuse("CREDENTIALS_WRONG_ACCOUNT", `credentials do not impersonate ${T.liveSa}`);
  const src = j.source_credentials as { type?: string } | undefined;
  if (!src || src.type !== "authorized_user") refuse("CREDENTIALS_BAD_SOURCE", "source credentials must be an authorized user (the interactive login)");
  if (Array.isArray(j.delegates) && j.delegates.length > 0) refuse("CREDENTIALS_DELEGATES", "delegation chains are not allowed");
  if (j.quota_project_id !== undefined && j.quota_project_id !== T.project) refuse("CREDENTIALS_WRONG_PROJECT", "quota project must be the target project");

  const apiKey = i.apiKey ?? "";
  if (!/^AIza[0-9A-Za-z_-]{35}$/.test(apiKey)) refuse("API_KEY_MISSING", "pass the public web API key (--api-key or PORTAL_LIVE_API_KEY)");
  return { credentialsPath: resolve(p), apiKey };
}
