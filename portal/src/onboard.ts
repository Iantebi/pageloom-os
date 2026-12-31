import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { audit } from "./audit.js";
import { db } from "./firebase.js";
import { createInvitation, INVITE_TTL_MS } from "./invitations.js";
import { APP_ID } from "./site-identity.js";
import { provisionTenant } from "./tenants.js";

/**
 * Staff onboarding in one step: open the client's tenant from a template's field schema (isolation self-check included),
 * then create a personal invitation. Pure server-side logic shared by the command line tool and the tests; it never sends mail.
 * The raw invitation token exists only in the return value - hand the link to the client yourself (or through a mail tool you trust).
 */
/** Generic templates shipped in this repository. A template made from one client's website is private: it lives outside the repository, in PRIVATE_TEMPLATES_DIR. */
export const TEMPLATES = ["landing-basic"] as const;
export type TemplateName = (typeof TEMPLATES)[number];
const PRIVATE_NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;
const findTemplate = (t: string): { dir: string; private: boolean } => {
  if ((TEMPLATES as readonly string[]).includes(t)) return { dir: fileURLToPath(new URL(`../templates/${t}`, import.meta.url)), private: false };
  const root = process.env.PRIVATE_TEMPLATES_DIR;
  if (root && PRIVATE_NAME.test(t) && existsSync(join(root, t, "schema.json"))) return { dir: join(root, t), private: true };
  throw new Error(`unknown template "${t}" (built in: ${TEMPLATES.join(", ")}; private ones need PRIVATE_TEMPLATES_DIR)`);
};
const readJson = (file: string) => JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
/** The app a private template was made from (its identity.json, required); null for a built-in, generic template. */
export const templateSource = (t: string): string | null => {
  const f = findTemplate(t);
  if (!f.private) return null;
  const id = readJson(join(f.dir, "identity.json")).sourceAppId;
  if (typeof id !== "string" || !APP_ID.test(id)) throw new Error(`template "${t}" has no valid source app ID`);
  return id;
};
export const templateSchema = (t: string) => readJson(join(findTemplate(t).dir, "schema.json"));

const input = z.object({
  name: z.string().min(2).max(100).regex(/^[^<>]*$/),
  email: z.string().email().max(254),
  template: z.string(),
  sourceAppId: z.string().regex(APP_ID).optional(), // required, and must match, when the template was made from one client's website
  idempotencyKey: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/).optional(),
  baseUrl: z.string().url().refine(u => /^https?:$/.test(new URL(u).protocol), "http(s) only"),
  siteUrl: z.string().url().refine(u => /^https?:$/.test(new URL(u).protocol), "http(s) only").optional(),
  actor: z.string().regex(/^[A-Za-z0-9_.@-]{2,64}$/).default("staff-cli"),
}).strict();
export type OnboardInput = z.input<typeof input>;

export interface OnboardResult { tenantId: string; reusedTenant: boolean; publicId: string; inviteLink: string; inviteToken: string; inviteExpiresAt: string; siteLink: string | null; checks: number; note: string }

export async function onboardClient(raw: OnboardInput): Promise<OnboardResult> {
  const i = input.parse(raw), email = i.email.toLowerCase();
  if (templateSource(i.template) !== (i.sourceAppId ?? null)) throw new Error(`source app does not match template "${i.template}": nothing was created`);
  const key = i.idempotencyKey ?? "onb-" + createHash("sha256").update(`${i.name}\n${email}\n${i.template}`).digest("hex").slice(0, 24);
  const t = await provisionTenant(i.actor, { name: i.name, idempotencyKey: key, schema: templateSchema(i.template) });
  const siteRef = db.doc(`tenants/${t.tenantId}/sites/main`);
  // checked and written in one transaction, so two runs at once cannot record different apps
  const publicId = await db.runTransaction(async tx => {
    const site = (await tx.get(siteRef)).data();
    // a re-run (same key) must never re-point an existing client at another source app
    if (site?.sourceAppId && site.sourceAppId !== (i.sourceAppId ?? null)) throw new Error("this site is recorded as built from another app: nothing was changed");
    if (typeof site?.publicId !== "string") throw new Error("the new site has no public id (provisioning is incomplete); nothing was invited");
    // The client's own site may post enquiries from its origin (and nobody else's). Set only when a site address is given.
    const change = { ...(i.siteUrl ? { allowedOrigins: [new URL(i.siteUrl).origin] } : {}), ...(i.sourceAppId ? { sourceAppId: i.sourceAppId } : {}) };
    if (Object.keys(change).length) tx.set(siteRef, change, { merge: true });
    return site.publicId;
  });
  if (!t.reused) await db.doc(`tenants/${t.tenantId}`).update({ phase: "prelaunch" }); // a new client starts in review-only mode; content management needs the owner's explicit switch to "live"
  const inv = await createInvitation(t.tenantId, i.actor, { email });
  await audit({ actorUid: i.actor, tenantId: t.tenantId, action: "onboard.invite", outcome: "allowed", detail: { reusedTenant: t.reused } });
  const base = i.baseUrl.replace(/\/+$/, "");
  return {
    tenantId: t.tenantId, reusedTenant: t.reused, publicId, checks: t.checks,
    inviteLink: `${base}/?invite=${inv.token}`, inviteToken: inv.token, inviteExpiresAt: inv.expiresAt,
    siteLink: i.siteUrl ? `${i.siteUrl.replace(/\/+$/, "")}/?site=${publicId}` : null,
    note: `Every run creates a NEW invitation (valid ${INVITE_TTL_MS / 86_400_000} days); earlier unused ones stay valid until they expire. The link is shown once.`,
  };
}
