import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { audit } from "./audit.js";
import { db } from "./firebase.js";
import { templateSchema, templateSource } from "./onboard.js";
import { provisionInput } from "./tenants.js";

/**
 * Moves an EXISTING client's site to another template (for example after it was opened from the wrong one). Dry run unless apply is set.
 * It never touches content: a site with a published version or a filled draft is refused. Feedback rounds, members and invitations are not read or changed.
 * The previous site record is written to backupDir before anything changes, and restoreSite() puts it back.
 */
export interface SwitchInput { tenantId: string; siteId: string; template: string; sourceAppId?: string; reviewOrigin?: string; apply?: boolean; backupDir?: string; actor?: string }

const ref = (t: string, s: string) => db.doc(`tenants/${t}/sites/${s}`);
const ID = /^[A-Za-z0-9_-]{1,64}$/;

export async function switchTemplate(i: SwitchInput) {
  if (!ID.test(i.tenantId) || !ID.test(i.siteId)) throw new Error("tenant and site IDs are required");
  const source = templateSource(i.template);
  if (source !== (i.sourceAppId ?? null)) throw new Error(`source app does not match template "${i.template}": nothing was changed`);
  const schema = provisionInput.shape.schema.parse(templateSchema(i.template));
  const origin = i.reviewOrigin ? new URL(i.reviewOrigin).origin : null;
  if (i.reviewOrigin && (origin !== i.reviewOrigin || !/^(https:\/\/|http:\/\/(127\.0\.0\.1|localhost)(:|$))/.test(origin))) throw new Error("review origin must be an exact https origin");
  const snap = await ref(i.tenantId, i.siteId).get();
  if (!snap.exists) throw new Error("no such tenant/site: nothing was changed");
  const before = snap.data()!;
  if (before.sourceAppId && before.sourceAppId !== source) throw new Error("the site is recorded as built from another app: nothing was changed");
  const content = ref(i.tenantId, i.siteId).collection("content");
  const [current, draft] = await Promise.all([content.doc("current").get(), content.doc("draft").get()]);
  if (current.exists) throw new Error("the site has published content: switching its fields would orphan it");
  if (Object.values((draft.data()?.values ?? {}) as Record<string, string>).some(Boolean)) throw new Error("the site has draft content: switching its fields would orphan it");

  const origins = Array.isArray(before.allowedOrigins) ? (before.allowedOrigins as string[]) : [];
  const next = { schema, ...(source ? { sourceAppId: source } : {}), ...(origin ? { allowedOrigins: [origin, ...origins.filter(o => o !== origin)] } : {}) }; // the dashboard opens the review on the FIRST address
  const plan = { removedFields: Object.keys(before.schema ?? {}).filter(k => !(k in schema)), addedFields: Object.keys(schema).filter(k => !(k in (before.schema ?? {}))), originsBefore: origins, originsAfter: next.allowedOrigins ?? origins };
  if (!i.apply) return { applied: false as const, plan };

  if (!i.backupDir) throw new Error("a backup folder is required to apply: nothing was changed");
  await mkdir(i.backupDir, { recursive: true });
  const backupFile = join(i.backupDir, `site-${i.tenantId}-${i.siteId}-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  await writeFile(backupFile, JSON.stringify({ tenantId: i.tenantId, siteId: i.siteId, site: before }, null, 2), { flag: "wx" });
  await ref(i.tenantId, i.siteId).set({ ...before, ...next });
  await audit({ actorUid: i.actor ?? "staff-cli", tenantId: i.tenantId, action: "site.template_switch", outcome: "allowed", detail: { siteId: i.siteId } });
  return { applied: true as const, plan, backupFile };
}

/** Puts back the site record saved by switchTemplate. */
export async function restoreSite(backupFile: string, actor = "staff-cli") {
  const b = JSON.parse(await readFile(backupFile, "utf8")) as { tenantId: string; siteId: string; site: Record<string, unknown> };
  if (!ID.test(b.tenantId) || !ID.test(b.siteId) || !b.site?.schema) throw new Error("not a site backup file");
  await ref(b.tenantId, b.siteId).set(b.site);
  await audit({ actorUid: actor, tenantId: b.tenantId, action: "site.template_restore", outcome: "allowed", detail: { siteId: b.siteId } });
}
