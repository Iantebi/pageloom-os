import { join } from "node:path";
import { fileURLToPath } from "node:url";
import express, { type Express, type Response } from "express";
import { db } from "./firebase.js";
import type { Req } from "./http.js";

const publicDir = fileURLToPath(new URL("../public/", import.meta.url));

/** Strict CSP for the SPA: same-origin scripts/styles only, no inline anything, no framing, no third parties. */
export const UI_CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob:; connect-src 'self'; font-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; object-src 'none'";

export function uiHeaders(res: Response, csp: string = UI_CSP) {
  res.set({ "Content-Security-Policy": csp, "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY", "Referrer-Policy": "no-referrer", "Strict-Transport-Security": "max-age=63072000; includeSubDomains", "Permissions-Policy": "camera=(), microphone=(), geolocation=()", "Cache-Control": "no-cache" });
}

/** Public web config of the Firebase project (apiKey/authDomain are not secrets) + optional local emulator. */
export interface WebAuth { apiKey: string; authDomain: string; projectId: string; emulatorHost?: string }
const LOOPBACK_HOST = /^(127\.0\.0\.1|localhost):\d{2,5}$/;
export function assertWebAuth(w: WebAuth) {
  if (!w.apiKey || !w.authDomain || !w.projectId) throw new Error("webAuth: apiKey, authDomain and projectId are required");
  if (w.emulatorHost !== undefined && !LOOPBACK_HOST.test(w.emulatorHost)) throw new Error("webAuth.emulatorHost must be a loopback host:port"); // never let config widen the CSP to arbitrary hosts
}
/** The CSP only gains the two Firebase Auth hosts (and the loopback emulator) when real sign-in is configured. */
export function uiCsp(w?: WebAuth, directUploads = false): string {
  if (!w && !directUploads) return UI_CSP;
  // Direct (signed-URL) uploads go from the browser to Cloud Storage, so that ONE host is allowed - only when that mode is on.
  const hosts = ["'self'", ...(w ? ["https://identitytoolkit.googleapis.com", "https://securetoken.googleapis.com"] : []), ...(w?.emulatorHost ? [`http://${w.emulatorHost}`] : []), ...(directUploads ? ["https://storage.googleapis.com"] : [])];
  return UI_CSP.replace("connect-src 'self'", `connect-src ${hosts.join(" ")}`);
}
export function registerConfig(app: Express, w: WebAuth | undefined, devLogin: boolean) {
  app.get("/config.json", (_req, res) => {
    if (w) return void res.json({ mode: "firebase", firebase: { apiKey: w.apiKey, authDomain: w.authDomain, projectId: w.projectId }, ...(w.emulatorHost ? { emulator: `http://${w.emulatorHost}` } : {}) });
    res.json({ mode: devLogin ? "dev" : "none" });
  });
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

/** Two entrances into the same page: /owner (owners and staff) and /client (clients). Which screen is drawn is decided in the page; what a signed-in user may do is decided by the server only. */
export const SURFACE_PATHS = ["/owner", "/owner/", "/client", "/client/"];
export function registerStatic(app: Express) {
  app.get(SURFACE_PATHS, (_req, res) => res.sendFile(join(publicDir, "index.html"), { dotfiles: "ignore" }));
  app.use(express.static(publicDir, { index: "index.html", dotfiles: "ignore", fallthrough: true,
    // The review loader/overlay are public, secret-free scripts that client sites load from another origin.
    setHeaders: (res, path) => { if (/[\\/]feedback[\\/][a-z]+\.js$/.test(path)) res.set({ "Cross-Origin-Resource-Policy": "cross-origin", "Cache-Control": "no-cache" }); } }));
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
    // status of each site (never content): has anything been published yet? Used by the owner's client list.
    const publishedSites: string[] = [];
    for (const s of sites) if ((await db.doc(`tenants/${id}/sites/${s}/content/current`).get()).exists) publishedSites.push(s);
    tenants.push({ id, name: String(t.data()!.name ?? id), sites, publishedSites, status: String(t.data()!.status ?? "active"), editingDisabled: t.data()!.editingDisabled === true, phase: t.data()!.phase === "prelaunch" ? "prelaunch" : "live" });
  }
  res.json({ data: { uid: p.uid, role: p.role, mfaRequired: !p.mfaOk, tenants } });
}
