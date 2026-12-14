import { createHash } from "node:crypto";
import type { Express, Request, Response } from "express";
import { z } from "zod";
import { audit } from "./audit.js";
import { ContentError } from "./content.js";
import { db } from "./firebase.js";
import { rateLimit, type LimitConfig } from "./rate-limit.js";

/**
 * Public enquiry form -> stored under the owning tenant: tenants/{t}/enquiries/{id}.
 *   POST /public/:publicId/enquiry   (JSON only, no sign-in)
 * The public id is resolved server-side (publicSites/{id}); a body can never name a tenant. Plain text only: nothing is ever
 * interpreted as HTML, and the panel must render it with textContent. Abuse limits: per IP, per site, size cap, honeypot, consent.
 * A browser may call it only from an origin listed in the site's `allowedOrigins` (preflight is refused otherwise).
 */
const ID = /^[A-Za-z0-9_-]{32}$/;
const clean = (max: number) => z.string().max(max).transform(s => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim());
export const enquiryInput = z.object({
  name: clean(100).pipe(z.string().min(1)),
  email: clean(254).pipe(z.union([z.literal(""), z.string().email()])).optional(),
  phone: clean(30).pipe(z.union([z.literal(""), z.string().regex(/^[0-9+\-() ]{5,30}$/)])).optional(),
  occasion: clean(60).optional(),
  guests: clean(20).optional(),
  location: clean(100).optional(),
  message: clean(2000).optional(),
  consent: z.literal(true),
  /** Which version of the form's consent wording the visitor saw (a short label chosen by the site, never the wording itself). Optional; stored as evidence. */
  consentVersion: z.string().regex(/^[A-Za-z0-9._-]{1,32}$/).optional(),
  website: z.string().max(200).optional(), // honeypot: real visitors never fill it
}).strict().refine(v => !!v.email || !!v.phone, { message: "MISSING_CONTACT", path: ["email"] });

export interface Enquiry { name: string; email: string; phone: string; occasion: string; guests: string; location: string; message: string; status: "new" | "handled"; createdAt: string; ipHash: string; consentVersion: string | null }

const fail = (res: Response, status: number, code: string) => void res.status(status).set("Cache-Control", "no-store").json({ error: { code } });

export function registerEnquiryRoutes(app: Express, limits: { enquiryIp: LimitConfig; enquirySite: LimitConfig }) {
  const route = "/public/:publicId/enquiry";
  const ipKey = (r: Request) => r.ip ?? "unknown", siteKey = (r: Request) => String(r.params.publicId);
  const allowed = async (publicId: string): Promise<{ tenantId: string; origins: string[] } | null> => {
    if (!ID.test(publicId)) return null;
    const map = (await db.doc(`publicSites/${publicId}`).get()).data();
    if (!map || typeof map.tenantId !== "string" || typeof map.siteId !== "string") return null;
    const origins = (await db.doc(`tenants/${map.tenantId}/sites/${map.siteId}`).get()).data()?.allowedOrigins;
    return { tenantId: map.tenantId, origins: Array.isArray(origins) ? origins.filter((o): o is string => typeof o === "string") : [] };
  };
  const cors = (res: Response, origin: string | undefined, origins: string[]) => {
    res.set("Vary", "Origin");
    if (origin && origins.includes(origin)) res.set({ "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Methods": "POST", "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Max-Age": "600" });
  };

  app.options(route, async (req, res) => {
    try { const s = await allowed(String(req.params.publicId)); cors(res, req.get("Origin"), s?.origins ?? []); res.status(204).end(); }
    catch { res.status(204).end(); }
  });

  app.post(route, rateLimit("enquiryIp", limits.enquiryIp, ipKey), rateLimit("enquirySite", limits.enquirySite, siteKey), async (req: Request, res: Response) => {
    res.set({ "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'" });
    try {
      const site = await allowed(String(req.params.publicId));
      if (!site) return fail(res, 404, "NOT_FOUND");
      cors(res, req.get("Origin"), site.origins);
      if (!req.is("application/json")) return fail(res, 415, "JSON_REQUIRED");
      const parsed = enquiryInput.safeParse(req.body);
      if (!parsed.success) {
        const missing = parsed.error.issues.some(i => i.message === "MISSING_CONTACT");
        return fail(res, 400, missing ? "MISSING_CONTACT" : "INVALID_ENQUIRY");
      }
      const v = parsed.data;
      if (v.website) return void res.status(201).json({ data: { ok: true } }); // bot: pretend success, store nothing
      const tenant = (await db.doc(`tenants/${site.tenantId}`).get()).data();
      if (!tenant || tenant.status !== "active") return fail(res, 404, "NOT_FOUND");
      const doc: Enquiry = {
        name: v.name, email: v.email ?? "", phone: v.phone ?? "", occasion: v.occasion ?? "", guests: v.guests ?? "", location: v.location ?? "", message: v.message ?? "",
        status: "new", createdAt: new Date().toISOString(), consentVersion: v.consentVersion ?? null, ipHash: createHash("sha256").update(`${site.tenantId}:${req.ip ?? ""}`).digest("hex").slice(0, 16),
      };
      const ref = await db.collection(`tenants/${site.tenantId}/enquiries`).add(doc);
      await audit({ actorUid: null, tenantId: site.tenantId, action: "enquiry.create", outcome: "allowed", detail: { id: ref.id } }).catch(() => undefined);
      res.status(201).json({ data: { ok: true } });
    } catch { fail(res, 500, "INTERNAL"); }
  });
}

/** Newest first, capped. Only the known plain-text fields leave the server (never the ip hash); the caller must render them as text. */
export async function listEnquiries(tenantId: string) {
  const snap = await db.collection(`tenants/${tenantId}/enquiries`).orderBy("createdAt", "desc").limit(100).get();
  return snap.docs.map(d => { const v = d.data() as Partial<Enquiry>; return { id: d.id, name: v.name ?? "", email: v.email ?? "", phone: v.phone ?? "", occasion: v.occasion ?? "", guests: v.guests ?? "", location: v.location ?? "", message: v.message ?? "", status: v.status ?? "new", createdAt: v.createdAt ?? "" }; });
}

/* ---------- staff management: handled flag, individual delete, subject export (all tenant-scoped, audit-logged by the route guard) ---------- */
const ENQ_ID = /^[A-Za-z0-9]{10,40}$/;
const enquiryRef = async (t: string, id: string) => {
  if (!ENQ_ID.test(id)) throw new ContentError(404, "NOT_FOUND", "no such enquiry");
  const ref = db.doc(`tenants/${t}/enquiries/${id}`);
  if (!(await ref.get()).exists) throw new ContentError(404, "NOT_FOUND", "no such enquiry"); // another tenant's id is simply "not found"
  return ref;
};
const statusInput = z.object({ status: z.enum(["new", "handled"]) }).strict();
/** Mark an enquiry handled or new again. Changes only the status field. */
export async function setEnquiryStatus(t: string, id: string, body: unknown) {
  const { status } = statusInput.parse(body);
  const ref = await enquiryRef(t, id);
  await ref.update({ status, handledAt: status === "handled" ? new Date().toISOString() : null }); // last handling activity, used by the retention tool
  return { id, status };
}
const deleteInput = z.object({ confirm: z.literal(true) }).strict();
/** Permanently delete ONE enquiry. Needs an explicit {"confirm": true}; the audit line (written by the route) holds the id only, never the content. */
export async function deleteEnquiry(t: string, id: string, body: unknown) {
  deleteInput.parse(body);
  const ref = await enquiryRef(t, id);
  await ref.delete();
  return { id, deleted: true };
}
const subjectInput = z.object({ email: z.string().max(254).optional(), phone: z.string().max(30).optional() }).strict()
  .refine(v => !!v.email?.trim() || !!v.phone?.trim(), { message: "MISSING_SUBJECT" });
const digits = (s: string) => s.replace(/\D/g, "");
/** Everything stored for one person (by exact e-mail or phone digits) in this tenant, as plain JSON for a subject-access request. Never includes the ip hash of others; includes consent evidence. */
export async function exportSubject(t: string, query: unknown) {
  const q = subjectInput.parse(query);
  const email = q.email?.trim().toLowerCase(), phone = q.phone ? digits(q.phone) : "";
  const snap = await db.collection(`tenants/${t}/enquiries`).orderBy("createdAt", "desc").limit(2000).get();
  const records = snap.docs.map(d => ({ id: d.id, ...(d.data() as Partial<Enquiry>) }))
    .filter(r => (!!email && (r.email ?? "").toLowerCase() === email) || (phone.length >= 5 && digits(r.phone ?? "") === phone));
  return { format: "pageloom-subject-export/1", tenantId: t, exportedAt: new Date().toISOString(), count: records.length, records };
}
