import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { z } from "zod";
import { audit } from "./audit.js";
import { db } from "./firebase.js";
import { createInvitation, INVITE_TTL_MS } from "./invitations.js";
import { provisionTenant } from "./tenants.js";

/**
 * Staff onboarding in one step: open the client's tenant from a template's field schema (isolation self-check included),
 * then create a personal invitation. Pure server-side logic shared by the command line tool and the tests; it never sends mail.
 * The raw invitation token exists only in the return value - hand the link to the client yourself (or through a mail tool you trust).
 */
export const TEMPLATES = ["landing-basic", "dear-ra-mona"] as const;
export type TemplateName = (typeof TEMPLATES)[number];
export const templateSchema = (t: string) => {
  if (!(TEMPLATES as readonly string[]).includes(t)) throw new Error(`unknown template "${t}" (known: ${TEMPLATES.join(", ")})`);
  return JSON.parse(readFileSync(new URL(`../templates/${t}/schema.json`, import.meta.url), "utf8")) as Record<string, unknown>;
};

const input = z.object({
  name: z.string().min(2).max(100).regex(/^[^<>]*$/),
  email: z.string().email().max(254),
  template: z.string(),
  idempotencyKey: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/).optional(),
  baseUrl: z.string().url().refine(u => /^https?:$/.test(new URL(u).protocol), "http(s) only"),
  siteUrl: z.string().url().refine(u => /^https?:$/.test(new URL(u).protocol), "http(s) only").optional(),
  actor: z.string().regex(/^[A-Za-z0-9_.@-]{2,64}$/).default("staff-cli"),
}).strict();
export type OnboardInput = z.input<typeof input>;

export interface OnboardResult { tenantId: string; reusedTenant: boolean; publicId: string; inviteLink: string; inviteToken: string; inviteExpiresAt: string; siteLink: string | null; checks: number; note: string }

export async function onboardClient(raw: OnboardInput): Promise<OnboardResult> {
  const i = input.parse(raw), email = i.email.toLowerCase();
  const key = i.idempotencyKey ?? "onb-" + createHash("sha256").update(`${i.name}\n${email}\n${i.template}`).digest("hex").slice(0, 24);
  const t = await provisionTenant(i.actor, { name: i.name, idempotencyKey: key, schema: templateSchema(i.template) });
  const site = (await db.doc(`tenants/${t.tenantId}/sites/main`).get()).data();
  const publicId = site?.publicId;
  if (typeof publicId !== "string") throw new Error("the new site has no public id (provisioning is incomplete); nothing was invited");
  // The client's own site may post enquiries from its origin (and nobody else's). Set only when a site address is given.
  if (i.siteUrl) await db.doc(`tenants/${t.tenantId}/sites/main`).set({ allowedOrigins: [new URL(i.siteUrl).origin] }, { merge: true });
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
