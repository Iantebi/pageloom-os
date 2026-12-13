import type { Express } from "express";
import { exportAccounts } from "./accounts.js";
import { exportTenant } from "./backup.js";
import { db } from "./firebase.js";
import type { ObjectStore } from "./storage.js";

/**
 * Daily backup trigger for Cloud Scheduler. Not a user endpoint: the caller must present a Google-signed ID token for exactly
 * one service account (checked by `authorize`, see caller-auth.ts). It backs up every tenant and then the accounts file, using the same
 * code and the same (prefixed, add-only) backup zone as the owner-triggered backups. One failing tenant never stops the others;
 * any failure makes the response 500 and writes an ERROR log line that the alert policy watches.
 */
export function registerScheduledBackup(app: Express, o: { store: ObjectStore; authorize: (authorization: string | undefined) => Promise<boolean> }) {
  app.post("/api/internal/backup-all", async (req, res) => {
    if (!(await o.authorize(req.header("authorization")))) { res.status(403).json({ error: { code: "FORBIDDEN" } }); return; }
    let tenants = 0; const failed: string[] = [];
    for (const d of (await db.collection("tenants").get()).docs) {
      try { await exportTenant(d.id, o.store); tenants++; }
      catch { failed.push(d.id); console.error(JSON.stringify({ severity: "ERROR", message: "scheduled-backup: tenant backup failed", tenantId: d.id })); }
    }
    let accounts = true;
    try { await exportAccounts(o.store); }
    catch { accounts = false; console.error(JSON.stringify({ severity: "ERROR", message: "scheduled-backup: accounts backup failed" })); }
    console.log(JSON.stringify({ severity: "INFO", message: "scheduled-backup: done", tenants, failedTenants: failed.length, accounts }));
    res.status(failed.length || !accounts ? 500 : 200).json({ tenants, failedTenants: failed.length, accounts });
  });
}
