import express from "express";
import { z } from "zod";
import { LIMITS } from "./media.js";
import { processQuarantined } from "./processing.js";
import type { ObjectStore, Scanner } from "./storage.js";

/**
 * The private scan service. It runs under the portal-scan identity (the only one that may read quarantine) and answers ONE
 * question: "process this uploaded object". Defence in depth on top of Cloud Run's own IAM (only portal-api holds run.invoker):
 *  - the caller's Google ID token must verify, with this service as audience and EXACTLY the portal-api account as the caller;
 *  - the request is strictly validated (server-shaped ids only), so no client-controlled path can ever reach a bucket;
 *  - any internal error answers 500 with no detail (the API then fails closed).
 */
export interface ScanServiceDeps {
  store: ObjectStore;
  scanner: Scanner;
  /** true only for the one allowed caller; must never throw into the handler (a throw counts as "no") */
  authorizeCaller: (authorizationHeader: string | undefined) => Promise<boolean>;
}

const Body = z.object({
  tenantId: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/),
  assetId: z.string().regex(/^[0-9a-f-]{36}$/),
  limit: z.number().int().positive().max(LIMITS.maxBytes),
  checkHead: z.boolean(),
}).strict();

export function createScanApp(d: ScanServiceDeps) {
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "4kb" }));
  app.get("/healthz", (_req, res) => { res.json({ ok: true }); }); // no data, no versions
  app.post("/scan", async (req, res) => {
    let allowed = false;
    try { allowed = await d.authorizeCaller(req.header("authorization")); } catch { allowed = false; }
    if (!allowed) { res.status(403).json({ error: "FORBIDDEN" }); return; }
    const p = Body.safeParse(req.body);
    if (!p.success) { res.status(400).json({ error: "BAD_REQUEST" }); return; }
    try { res.json(await processQuarantined(d.store, d.scanner, p.data)); }
    catch { res.status(500).json({ error: "INTERNAL" }); }
  });
  app.use((_req, res) => { res.status(404).json({ error: "NOT_FOUND" }); });
  return app;
}
