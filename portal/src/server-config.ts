/** The ONLY two projects this code may run in. Anything else is refused at start-up. */
export const PILOT = "pageloom-portal-pilot";
export const PROD = "pageloom-portal-prod";
export const ALLOWED_PROJECTS = [PILOT, PROD] as const;
/** Backups live in a SEPARATE project (E4). portal-api holds only objectCreator + objectViewer there: it can add and read, never overwrite or delete. */
export const BACKUP_PROJECT = "pageloom-portal-backup";
export const BACKUP_BUCKET = `${BACKUP_PROJECT}-data`;

/**
 * The live project this process is configured for. Both the project (GCLOUD_PROJECT) and the explicit switch
 * (PORTAL_LIVE_PROJECT, or the older PORTAL_LIVE_PILOT used by the running pilot) must name the same allowed project.
 */
export function liveProject(env: NodeJS.ProcessEnv = process.env): string {
  const p = env.GCLOUD_PROJECT ?? "", sw = env.PORTAL_LIVE_PROJECT ?? env.PORTAL_LIVE_PILOT ?? "";
  if (!(ALLOWED_PROJECTS as readonly string[]).includes(p) || sw !== p) throw new Error(`PORTAL_LIVE_PROJECT and GCLOUD_PROJECT must both name one of: ${ALLOWED_PROJECTS.join(", ")}`);
  return p;
}
export interface ProjectConfig { project: string; apiAccount: string; scanAccount: string; buckets: { quarantine: string; clean: string; published: string }; backupPrefix: string; authDomain: string }
export function projectConfig(project: string): ProjectConfig {
  if (!(ALLOWED_PROJECTS as readonly string[]).includes(project)) throw new Error("project not allowed");
  return {
    project,
    apiAccount: `portal-api@${project}.iam.gserviceaccount.com`,
    scanAccount: `portal-scan@${project}.iam.gserviceaccount.com`,
    buckets: { quarantine: `${project}-quarantine`, clean: `${project}-clean`, published: `${project}-published` },
    // pilot keeps its existing, unprefixed layout; production writes under "prod/" in the shared backup bucket
    backupPrefix: project === PROD ? "prod/" : "",
    authDomain: `${project}.firebaseapp.com`,
  };
}
// kept for the pilot-only live scripts and tests
export const API_ACCOUNT = projectConfig(PILOT).apiAccount;
export const SCAN_ACCOUNT = projectConfig(PILOT).scanAccount;
export const buckets = () => projectConfig(PILOT).buckets;
export function need(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`missing required setting ${name}`);
  return v;
}
