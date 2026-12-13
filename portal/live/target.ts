import { ALLOWED_PROJECTS, PILOT, PROD, projectConfig } from "../src/server-config.js";

/** Project numbers (they are part of the Cloud Run URLs). Public, not secret. */
const NUMBERS: Record<string, string> = { [PILOT]: "727079433907", [PROD]: "528826610064" };

export interface LiveTarget {
  project: string; web: string; direct: string; scan: string; liveSa: string; apiSa: string; scanSa: string;
  buckets: { quarantine: string; clean: string; published: string };
  /** Object-name prefix of this project's backups inside the shared backup bucket ("" for the pilot). */
  backupPrefix: string;
}

/**
 * The ONE place that decides which deployed project a live check talks to. Only the two allow-listed projects are possible;
 * anything else (including pageloom-os-production) throws. With no switch set it is the pilot (the historical default).
 * If both switches are set they must agree.
 */
export function resolveTarget(env: NodeJS.ProcessEnv = process.env): LiveTarget {
  const a = env.PORTAL_LIVE_PROJECT, b = env.PORTAL_LIVE_PILOT;
  if (a !== undefined && b !== undefined && a !== b) throw new Error("PORTAL_LIVE_PROJECT and PORTAL_LIVE_PILOT disagree");
  const p = a ?? b ?? PILOT;
  if (!(ALLOWED_PROJECTS as readonly string[]).includes(p)) throw new Error(`live checks may only target ${ALLOWED_PROJECTS.join(" or ")}`);
  const c = projectConfig(p), n = NUMBERS[p]!;
  return {
    project: p, web: `https://${p}.web.app`, direct: `https://portal-api-${n}.europe-west1.run.app`, scan: `https://portal-scan-${n}.europe-west1.run.app`,
    liveSa: `portal-livecheck@${p}.iam.gserviceaccount.com`, apiSa: c.apiAccount, scanSa: c.scanAccount, buckets: c.buckets, backupPrefix: c.backupPrefix,
  };
}
export const TARGET: LiveTarget = (() => { try { return resolveTarget(); } catch { return resolveTarget({}); } })();
