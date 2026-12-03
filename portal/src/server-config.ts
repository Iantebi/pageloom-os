export const PILOT = "pageloom-portal-pilot";
export const API_ACCOUNT = `portal-api@${PILOT}.iam.gserviceaccount.com`;
export const SCAN_ACCOUNT = `portal-scan@${PILOT}.iam.gserviceaccount.com`;
export const buckets = () => ({ quarantine: `${PILOT}-quarantine`, clean: `${PILOT}-clean`, published: `${PILOT}-published` }) as const;
export function need(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`missing required setting ${name}`);
  return v;
}
