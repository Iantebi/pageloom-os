import { z } from "zod";

/**
 * Which website belongs to which client. Two apps can carry the same brand and look alike, so a copy is identified by the builder app ID it was
 * built from, never by a name. Every check here fails closed: a missing, malformed or different identifier is an error.
 */
export const APP_ID = /^[a-f0-9]{24}$/;
const tenantId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/), siteId = z.string().regex(/^[A-Za-z0-9_-]{1,40}$/), sourceAppId = z.string().regex(APP_ID);

/** Written by the copy's build into its folder as .site-identity.json (a dot file, so it is never served). */
export const identitySchema = z.object({
  tenantId, siteId, sourceAppId,
  pages: z.array(z.string().regex(/^\/([a-z0-9-]{1,40})?$/)).min(1).max(20),
}).strict();
export type SiteIdentity = z.infer<typeof identitySchema>;
export const IDENTITY_FILE = ".site-identity.json";

/** The deployment (environment) and the built copy (manifest) must name the same client, site and source app. */
export function assertIdentity(expected: { tenantId: string; siteId: string; sourceAppId: string }, manifest: unknown): SiteIdentity {
  const want = z.object({ tenantId, siteId, sourceAppId }).strict().parse(expected), got = identitySchema.parse(manifest);
  for (const k of ["tenantId", "siteId", "sourceAppId"] as const) if (want[k] !== got[k]) throw new Error(`site identity mismatch: ${k}`);
  return got;
}

/** Build-time check: the source (and the published page) may mention the declared app's ID only, and must mention it. */
export function assertSourceApp(appId: string, texts: string[]): void {
  if (!APP_ID.test(appId)) throw new Error("source app ID is missing or malformed");
  const found = new Set<string>();
  for (const t of texts) for (const m of t.matchAll(/(?:apps|images\/public|files\/mp\/public)\/([a-f0-9]{24})(?![a-f0-9])/g)) found.add(m[1]!);
  if (!found.has(appId)) throw new Error(`the source never refers to app ${appId}: wrong source, or nothing to verify it by`);
  const others = [...found].filter(id => id !== appId);
  if (others.length) throw new Error(`the source refers to another app: ${others.join(", ")}`);
}
