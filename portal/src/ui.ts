import { fileURLToPath } from "node:url";
import express, { type Express, type Response } from "express";
import { db } from "./firebase.js";
import type { Req } from "./http.js";

const publicDir = fileURLToPath(new URL("../public/", import.meta.url));

/** Strict CSP for the SPA: same-origin scripts/styles only, no inline anything, no framing, no third parties. */
export const UI_CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob:; connect-src 'self'; font-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; object-src 'none'";

export function uiHeaders(res: Response) {
  res.set({ "Content-Security-Policy": UI_CSP, "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY", "Referrer-Policy": "no-referrer", "Strict-Transport-Security": "max-age=63072000; includeSubDomains", "Permissions-Policy": "camera=(), microphone=(), geolocation=()", "Cache-Control": "no-cache" });
}

/**
 * PROTOTYPE ONLY: signs in against the Auth *emulator* so the SPA can be exercised without the
 * Firebase JS SDK. Registered only when enabled (dev server / tests). Production uses Firebase Auth
 * (Identity Platform) in the browser with MFA; this route must not exist there.
 */
export function registerDevLogin(app: Express) {
  app.post("/dev/login", async (req, res) => {
    const { email, password } = (req.body ?? {}) as { email?: unknown; password?: unknown };
    if (typeof email !== "string" || typeof password !== "string") return void res.status(400).json({ error: { code: "INVALID_REQUEST" } });
    const r = await fetch(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password, returnSecureToken: true }) });
    if (!r.ok) return void res.status(401).json({ error: { code: "UNAUTHENTICATED" } });
    res.json({ idToken: ((await r.json()) as { idToken: string }).idToken });
  });
}

export function registerStatic(app: Express) {
  app.use(express.static(publicDir, { index: "index.html", dotfiles: "ignore", fallthrough: true }));
}

/** What the signed-in user may see in the site picker: derived from the SERVER-side membership only. */
export async function meHandler(req: Req, res: Response) {
  const p = req.principal!;
  if (p.member.disabled) return void res.status(403).json({ error: { code: "ACCOUNT_DISABLED" } });
  const ids = p.role === "owner" ? (await db.collection("tenants").get()).docs.map(d => d.id) : p.member.tenantIds;
  const tenants = [];
  for (const id of ids) {
    const t = await db.doc(`tenants/${id}`).get();
    if (!t.exists) continue;
    const sites = (await db.collection(`tenants/${id}/sites`).get()).docs.map(d => d.id);
    tenants.push({ id, name: String(t.data()!.name ?? id), sites });
  }
  res.json({ data: { uid: p.uid, role: p.role, mfaRequired: !p.mfaOk, tenants } });
}
