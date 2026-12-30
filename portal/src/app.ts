import express, { type NextFunction, type Request, type Response } from "express";
import type { DecodedIdToken } from "firebase-admin/auth";
import { z } from "zod";
import { audit } from "./audit.js";
import { auth, db } from "./firebase.js";
import { ContentError, getContent, listVersions, publish, restore, saveDraft } from "./content.js";
import { registerAssetRoutes } from "./assets.js";
import { exportAccounts, restoreAccounts } from "./accounts.js";
import { ensureNotRestoring, exportTenant, restoreTenant } from "./backup.js";
import { guarded, makeAuthenticate, type Req } from "./http.js";
import type { UploadSlots } from "./upload-url.js";
import { claimInvitation, createInvitation, listInvitations, markInvitationOpened, markInvitationSent } from "./invitations.js";
import { DEFAULT_LIMITS, rateLimit, type LimitName, type Limits } from "./rate-limit.js";
import { provisionTenant } from "./tenants.js";
import { onboardClient, TEMPLATES } from "./onboard.js";
import { deleteEnquiry, exportSubject, listEnquiries, registerEnquiryRoutes, setEnquiryStatus } from "./enquiries.js";
import { disableMember, eraseMember, requestErasure } from "./members.js";
import { runEnquiryRetention } from "./enquiry-retention.js";
import { exportFeedback, feedbackOverview } from "./feedback-admin.js";
import { purgeSiteAttachments, runRetention } from "./feedback-retention.js";
import { listApprovers, setApprovers } from "./feedback-approvers.js";
import { exchangeReviewCode, mintReviewSession, registerFeedbackCors, revokeReviewSessions } from "./review-session.js";
import { approve, authorizePublish, completeRound, createItem, deleteItem, getFeedback, listItems, openRound, parseRound, setItemStatus, submitRound, updateItem } from "./feedback.js";
import { registerScheduledBackup } from "./scheduled-backup.js";
import { registerPublicRoutes } from "./public-site.js";
import { assertWebAuth, meHandler, registerConfig, registerDevLogin, registerStatic, uiCsp, uiHeaders, type WebAuth } from "./ui.js";
import { processQuarantined, type Processor } from "./processing.js";
import { failClosedScanner, MemoryStore, type ObjectStore, type Scanner } from "./storage.js";

export interface Deps {
  store: ObjectStore; scanner: Scanner; devLogin: boolean;
  /** "staff" (default): owner/admin requests need a second factor in the ID token. "off" is for local demo/tests only. */
  mfaMode: "off" | "staff";
  limits: Partial<Limits>;
  /** Direct-to-bucket signed uploads. Absent = bytes go through the API (development/tests). */
  uploads: UploadSlots;
  /** Quarantine processing in a separate (scan) service under its own identity. Absent = in-process (development/tests). */
  processor: Processor;
  verify: (token: string) => Promise<DecodedIdToken>;
  /** Real sign-in (Firebase Auth / Identity Platform) for the SPA. Without it the SPA has no sign-in unless devLogin is on. */
  webAuth: WebAuth;
  /** Scheduler trigger for the daily backup: absent = the endpoint does not exist. Returns true only for the one allowed service account. */
  backupCaller: (authorization: string | undefined) => Promise<boolean>;
}

/** Defaults are safe: in-memory store, a scanner that always fails (nothing publishes), MFA required for staff. */
export function createApp(deps: Partial<Deps> = {}) {
  const store = deps.store ?? new MemoryStore(), scanner = deps.scanner ?? failClosedScanner, mfaMode = deps.mfaMode ?? "staff";
  const verify = deps.verify ?? ((t: string) => auth.verifyIdToken(t, true)); // true = reject revoked sessions
  const lim = (n: LimitName) => ({ ...DEFAULT_LIMITS, ...deps.limits })[n];
  const byUid = (r: Request) => (r as Req).principal?.uid ?? (r as Req).identity?.uid ?? "anon", byIp = (r: Request) => r.ip ?? "unknown";

  if (deps.webAuth) assertWebAuth(deps.webAuth);
  const csp = uiCsp(deps.webAuth, !!deps.uploads);
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "64kb" }));
  app.use((req, res, next) => {
    if (!req.path.startsWith("/api")) { uiHeaders(res, csp); return next(); }
    res.set({ "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store", "Content-Security-Policy": "default-src 'none'", "Strict-Transport-Security": "max-age=63072000; includeSubDomains" }); next();
  });
  if (deps.backupCaller) registerScheduledBackup(app, { store, authorize: deps.backupCaller });
  registerEnquiryRoutes(app, { enquiryIp: lim("enquiryIp"), enquirySite: lim("enquirySite") }); // before the read-only /public handler (which refuses POST)
  registerPublicRoutes(app, store, lim("public")); // published content only; registered before the SPA/static handlers
  registerConfig(app, deps.webAuth, deps.devLogin === true);
  registerStatic(app);
  if (deps.devLogin === true) { app.use("/dev/login", rateLimit("login", lim("login"), byIp)); registerDevLogin(app); }

  // No sign-in exists yet when a link is first opened. Records a time only; the answer is always the same.
  app.post("/api/invitations/opened", rateLimit("inviteOpenIp", lim("inviteClaim"), byIp), async (req, res) => {
    try { await markInvitationOpened(req.body); } catch { /* tracking must never break the page */ }
    res.status(204).end();
  });

  // Invitation claim: identity only (a new user has no membership yet). Limited per IP and per user.
  app.post("/api/invitations/claim", makeAuthenticate({ verify, mfaMode }, false), rateLimit("inviteClaimIp", lim("inviteClaim"), byIp), rateLimit("inviteClaim", lim("inviteClaim"), byUid), async (req: Req, res: Response) => {
    const id = req.identity!;
    try {
      const r = await claimInvitation(id, req.body);
      await audit({ actorUid: id.uid, tenantId: r.tenantId, action: "invite.claim", outcome: "allowed" });
      console.log(JSON.stringify({ severity: "NOTICE", event: "portal.invite_claimed", tenantId: r.tenantId, at: new Date().toISOString() })); // same log-alert channel as feedback; no e-mail or name
      res.json({ data: r });
    } catch (e) {
      await audit({ actorUid: id.uid, tenantId: null, action: "invite.claim", outcome: "denied" });
      if (e instanceof ContentError) return void res.status(e.status).json({ error: { code: e.code } });
      res.status(500).json({ error: { code: "INTERNAL" } });
    }
  });

  registerFeedbackCors(app); // before authentication: preflights carry no token
  // The one-time code is the credential here, so this route sits before authentication. Limited per IP (fails closed).
  app.post("/api/tenants/:tenantId/sites/:siteId/feedback/review-exchange", rateLimit("reviewExchangeIp", lim("reviewExchange"), byIp), async (req: Req, res: Response) => {
    try {
      const data = await exchangeReviewCode(String(req.params.tenantId), String(req.params.siteId), req.get("Origin"), req.body);
      if (!data) return void res.status(401).json({ error: { code: "UNAUTHENTICATED" } });
      res.status(201).json({ data });
    } catch { res.status(500).json({ error: { code: "INTERNAL" } }); }
  });
  app.use("/api", makeAuthenticate({ verify, mfaMode, review: true }), rateLimit("api", lim("api"), byUid, true));
  // Ends the caller's own review links and sessions (the Portal calls it on sign-out). A review token cannot reach it.
  app.post("/api/review-sessions/revoke", async (req, res) => {
    try { res.json({ data: await revokeReviewSessions((req as Req).principal!.uid) }); } catch { res.status(500).json({ error: { code: "INTERNAL" } }); }
  });
  app.get("/api/me", meHandler);
  app.get("/api/feedback/overview", async (req, res) => { // staff dashboard; every tenant is individually authorized inside
    const p = (req as Req).principal!;
    if (p.role === "client") return void res.status(403).json({ error: { code: "FORBIDDEN" } });
    res.json({ data: await feedbackOverview(p) });
  });

  // Enquiry retention: owner only, dry run unless {"dryRun": false}, and the period is always passed explicitly (no default exists until the owner decides one).
  app.post("/api/enquiries/retention", async (req, res) => {
    const p = (req as Req).principal!;
    if (p.role !== "owner" || p.member.disabled || !p.mfaOk) return void res.status(403).json({ error: { code: "FORBIDDEN" } });
    const o = z.object({ olderThanDays: z.number().int().min(30).max(3650), dryRun: z.boolean().optional(), tenantId: z.string().min(1).max(128).optional(), handledOnly: z.boolean().optional() }).strict().safeParse(req.body ?? {});
    if (!o.success) return void res.status(400).json({ error: { code: "INVALID_REQUEST" } });
    const out = await runEnquiryRetention({ ...o.data, dryRun: o.data.dryRun ?? true });
    await audit({ actorUid: p.uid, tenantId: o.data.tenantId ?? null, action: "enquiries.retention_run", outcome: "allowed", detail: { dryRun: out.dryRun, olderThanDays: out.olderThanDays, handledOnly: out.handledOnly, count: out.count } });
    res.json({ data: out });
  });

  // Retention policy run. Owner only. Reports by default; it deletes files only with an explicit {"dryRun": false}. Nothing schedules it.
  app.post("/api/feedback/retention", async (req, res) => {
    const p = (req as Req).principal!;
    if (p.role !== "owner") return void res.status(403).json({ error: { code: "FORBIDDEN" } });
    const { dryRun } = z.object({ dryRun: z.boolean().optional() }).strict().parse(req.body ?? {});
    const out = await runRetention(store, p.uid, { dryRun: dryRun ?? true });
    await audit({ actorUid: p.uid, tenantId: null, action: "feedback.retention_run", outcome: "allowed", detail: { dryRun: out.dryRun, sites: out.results.length, files: out.results.reduce((n, r) => n + r.files, 0) } });
    res.json({ data: out });
  });

  app.locals.restoreGate = (t: string) => ensureNotRestoring(t, store);
  const site = "/api/tenants/:tenantId/sites/:siteId";
  app.get(`${site}/content`, guarded("content.read", (_r, _p, t, s) => getContent(t, s)));
  app.put(`${site}/draft`, guarded("content.edit", (r, p, t, s) => saveDraft(t, s, p, r.body)));
  app.get("/api/tenants/:tenantId/enquiries", guarded("enquiries.read", (_r, _p, t) => listEnquiries(t))); // read-only; same access as the site's own content
  // Enquiry management. Handled flag: any member of the tenant. Delete and subject export: staff only. Every route is tenant-scoped by guarded().
  app.get("/api/tenants/:tenantId/enquiries/export", guarded("enquiries.export", (r, _p, t) => exportSubject(t, r.query)));
  app.put("/api/tenants/:tenantId/enquiries/:id/status", guarded("enquiries.handle", (r, _p, t) => setEnquiryStatus(t, String(r.params.id), r.body)));
  app.post("/api/tenants/:tenantId/enquiries/:id/delete", guarded("enquiries.delete", (r, _p, t) => deleteEnquiry(t, String(r.params.id), r.body)));
  // Client accounts: staff disable/enable; erasure is request first (client for self, staff for any), then owner-confirmed.
  app.put("/api/tenants/:tenantId/members/:uid/disabled", guarded("members.manage", (r, p, t) => disableMember(t, String(r.params.uid), p, r.body)));
  app.post("/api/tenants/:tenantId/members/:uid/erasure-request", guarded("members.request_erasure", (r, p, t) => requestErasure(t, String(r.params.uid), p), 201));
  app.post("/api/tenants/:tenantId/members/:uid/erase", guarded("members.erase", (r, p, t) => eraseMember(t, String(r.params.uid), p, r.body)));
  app.post(`${site}/publish`, guarded("content.publish", (_r, p, t, s) => publish(t, s, p, store), 201));
  app.get(`${site}/versions`, guarded("content.read", (_r, _p, t, s) => listVersions(t, s)));
  app.post(`${site}/restore/:version`, guarded("content.restore", (r, p, t, s) => {
    const v = Number(r.params.version);
    if (!Number.isInteger(v) || v < 1) throw new ContentError(400, "INVALID_VERSION", "bad version");
    return restore(t, s, p, v, store);
  }, 201));
  // Visual feedback (phase 1): rounds, numbered items, server-side lock, final client approval. See feedback.ts.
  const fb = `${site}/feedback`;
  app.get(fb, guarded("feedback.read", (_r, p, t, s) => getFeedback(t, s, p)));
  // Who may give the final approval: staff can see the list, only the owner can change it (checked again inside setApprovers).
  app.get(`${fb}/approvers`, guarded("feedback.admin", (_r, _p, t) => listApprovers(t)));
  app.put(`${fb}/approvers`, guarded("feedback.admin", (r, p, t) => setApprovers(t, r.body, p)));
  app.post(`${fb}/rounds`, guarded("feedback.open", (r, p, t, s) => openRound(t, s, p, r.body), 201));
  app.get(`${fb}/rounds/:n/items`, guarded("feedback.read", (r, _p, t, s) => listItems(t, s, parseRound(r.params.n))));
  app.post(`${fb}/rounds/:n/items`, guarded("feedback.write", (r, p, t, s) => createItem(t, s, parseRound(r.params.n), p, r.body), 201));
  app.put(`${fb}/rounds/:n/items/:itemId`, guarded("feedback.write", (r, _p, t, s) => updateItem(t, s, parseRound(r.params.n), r.params.itemId, r.body)));
  app.delete(`${fb}/rounds/:n/items/:itemId`, guarded("feedback.write", (r, _p, t, s) => deleteItem(t, s, parseRound(r.params.n), r.params.itemId)));
  app.post(`${fb}/rounds/:n/submit`, guarded("feedback.submit", (r, p, t, s) => submitRound(t, s, parseRound(r.params.n), p), 201));
  app.put(`${fb}/rounds/:n/items/:itemId/status`, guarded("feedback.admin", (r, p, t, s) => setItemStatus(t, s, parseRound(r.params.n), r.params.itemId, p, r.body)));
  app.post(`${fb}/rounds/:n/complete`, guarded("feedback.admin", (r, p, t, s) => completeRound(t, s, parseRound(r.params.n), p), 201));
  app.get(`${fb}/export`, guarded("feedback.read", (_r, _p, t, s) => exportFeedback(t, s)));
  // Staff only: delete this site's attachment FILES on request (the record and approval stay). Add {"dryRun": true} to only count.
  app.post(`${fb}/attachments/purge`, guarded("feedback.admin", async (r, p, t, s) => {
    const { dryRun } = z.object({ dryRun: z.boolean().optional() }).strict().parse(r.body ?? {});
    const out = await purgeSiteAttachments(store, t, s, "client_request", p.uid, dryRun ?? false);
    if (!out.dryRun) await audit({ actorUid: p.uid, tenantId: t, action: "feedback.attachments_purged", outcome: "allowed", detail: { siteId: s, files: out.files } });
    return out;
  }));
  app.post(`${fb}/review-session`, guarded("feedback.write", (r, p, t, s) => mintReviewSession(t, s, p, r.body), 201));
  app.post(`${fb}/approval`, guarded("feedback.approve", (r, p, t, s) => approve(t, s, p, r.body), 201));
  app.post(`${fb}/publish-authorization`, guarded("feedback.approve", (r, p, t, s) => authorizePublish(t, s, p, r.body), 201));
  const processor: Processor = deps.processor ?? (a => processQuarantined(store, scanner, a));
  registerAssetRoutes(app, store, scanner, rateLimit("upload", lim("upload"), byUid), deps.uploads, deps.processor);

  app.post("/api/tenants", rateLimit("provision", lim("provision"), byUid), guarded("tenant.create", (r, p) => provisionTenant(p.uid, r.body), 201));
  // Owner-only, same gate as tenant creation (owner role + second factor). The owner panel's "new client": the existing staff onboarding
  // (tenant from a template + isolation self-check + one invitation). Nothing is emailed; the raw token is returned once so the panel can show the link.
  app.post("/api/owner/clients", rateLimit("provision", lim("provision"), byUid), guarded("tenant.create", async (r, p) => {
    const i = z.object({ name: z.string().min(2).max(100).regex(/^[^<>]*$/), email: z.string().email().max(254), template: z.enum(TEMPLATES), siteUrl: z.string().url().max(300).refine(u => /^https?:$/.test(new URL(u).protocol), "http(s) only").optional() }).strict().parse(r.body);
    const o = await onboardClient({ ...i, baseUrl: "https://link.invalid", actor: p.uid });
    return { tenantId: o.tenantId, reused: o.reusedTenant, inviteToken: o.inviteToken, inviteExpiresAt: o.inviteExpiresAt };
  }, 201));
  app.post("/api/tenants/:tenantId/invitations", rateLimit("inviteCreate", lim("inviteCreate"), byUid), guarded("invite.create", (r, p, t) => createInvitation(t, p.uid, r.body), 201));
  app.get("/api/tenants/:tenantId/invitations", guarded("invite.create", (_r, _p, t) => listInvitations(t)));
  app.post("/api/tenants/:tenantId/invitations/:id/sent", guarded("invite.create", (r, p, t) => markInvitationSent(t, String(r.params.id), p.uid, r.body)));
  app.post("/api/tenants/:tenantId/freeze", guarded("tenant.freeze", async (r, _p, t) => { await db.doc(`tenants/${t}`).update({ editingDisabled: r.body?.disabled === true }); return { tenantId: t, editingDisabled: r.body?.disabled === true }; }));
  // Owner only: "prelaunch" = the client can only review the website (Feedback); "live" = Client Portal content management is available.
  app.post("/api/tenants/:tenantId/phase", guarded("tenant.phase", async (r, p, tn) => { const phase = r.body?.phase; if (phase !== "prelaunch" && phase !== "live") throw new ContentError(400, "BAD_PHASE", "phase must be prelaunch or live"); await db.doc(`tenants/${tn}`).update({ phase }); await audit({ actorUid: p.uid, tenantId: tn, action: "tenant.phase", outcome: "allowed", detail: { phase } }); return { tenantId: tn, phase }; }));
  app.get("/api/tenants/:tenantId/audit", guarded("audit.read", async (_r, _p, t) => (await db.collection("auditLog").where("tenantId", "==", t).orderBy("at", "desc").limit(100).get()).docs.map(d => d.data())));

  // Owner-only. Restore is destructive for that ONE tenant, so it needs the exact confirmation phrase,
  // a (MFA-gated) owner, and it takes a pre-restore backup first.
  app.post("/api/tenants/:tenantId/backup", guarded("backup.run", async (_r, _p, t) => ({ backupId: await exportTenant(t, store) }), 201));
  app.post("/api/tenants/:tenantId/restore-backup", guarded("backup.restore", async (r, _p, t) => {
    const { backupId, confirm } = z.object({ backupId: z.string().max(64), confirm: z.string().max(100) }).strict().parse(r.body);
    if (confirm !== `RESTORE ${t}`) throw new ContentError(400, "CONFIRMATION_REQUIRED", "Type the exact confirmation phrase");
    return restoreTenant(t, backupId, store, processor); // restored images go through quarantine and the same scan as every upload
  }));

  // Identity/membership backup (global, owner-only). Restore needs the exact phrase and only creates what is missing.
  app.post("/api/accounts/backup", guarded("accounts.backup", async () => ({ backupId: await exportAccounts(store) }), 201));
  app.post("/api/accounts/restore", guarded("accounts.restore", async r => {
    const { backupId, confirm } = z.object({ backupId: z.string().max(64), confirm: z.string().max(100) }).strict().parse(r.body);
    if (confirm !== "RESTORE ACCOUNTS") throw new ContentError(400, "CONFIRMATION_REQUIRED", "Type the exact confirmation phrase");
    return restoreAccounts(backupId, store);
  }));

  app.use((_req, res) => res.status(404).json({ error: { code: "NOT_FOUND" } }));
  // Body-parser errors (oversized/malformed bodies): generic, no internals.
  app.use((err: { status?: number }, _req: Request, res: Response, _next: NextFunction) => res.status(err.status === 413 ? 413 : 400).json({ error: { code: err.status === 413 ? "TOO_LARGE" : "INVALID_REQUEST" } }));
  return app;
}
