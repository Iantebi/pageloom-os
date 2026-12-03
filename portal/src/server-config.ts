export const PILOT = "pageloom-portal-pilot";
export const API_ACCOUNT = `portal-api@${PILOT}.iam.gserviceaccount.com`;
export const SCAN_ACCOUNT = `portal-scan@${PILOT}.iam.gserviceaccount.com`;
/** Backups live in a SEPARATE project (E4). portal-api holds only objectCreator + objectViewer there: it can add and read, never overwrite or delete. */
export const BACKUP_PROJECT = "pageloom-portal-backup";
export const BACKUP_BUCKET = `${BACKUP_PROJECT}-data`;
export const buckets = () => ({ quarantine: `${PILOT}-quarantine`, clean: `${PILOT}-clean`, published: `${PILOT}-published` }) as const;
export function need(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`missing required setting ${name}`);
  return v;
}
