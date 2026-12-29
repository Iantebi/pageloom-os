// Keeps a personal invitation across a page refresh, the e-mail-verification round trip and a sign-in redirect, in this browser (localStorage: it survives
// a new tab, is never sent anywhere, and the token is still stripped from the address bar at once). It is the only thing the portal keeps in browser
// storage (sign-in tokens stay in memory). Why this is acceptable: the invitation is single use, expires on the server, and only works for the invited
// e-mail after that e-mail is verified, so a copy found on a shared device is useless to anyone else. It is still kept short-lived and tidy:
//  - it carries a timestamp and is dropped after MAX_AGE_MS (the longest invitation the server issues is 30 days; a stored copy lives no longer than 7);
//  - it is removed as soon as the portal gives a final answer (claimed, or refused for any reason);
//  - a malformed or foreign value is ignored and removed.
const KEY = "pl_invite", SHAPE = /^[A-Za-z0-9_-]{20,100}$/;
export const MAX_AGE_MS = 7 * 24 * 3600 * 1000;

const remove = s => { try { s.removeItem(KEY); } catch { /* ignore */ } };

/** The token from the address (and remembered), else the still-fresh one remembered in this browser. null when there is none. */
export function loadInvite(search, storage, now = Date.now()) {
  let fromUrl = null;
  try { fromUrl = new URLSearchParams(search || "").get("invite"); } catch { /* ignore */ }
  if (fromUrl && !SHAPE.test(fromUrl)) fromUrl = null;
  try {
    if (fromUrl) { storage.setItem(KEY, JSON.stringify({ t: fromUrl, at: now })); return fromUrl; }
    const raw = storage.getItem(KEY); if (raw === null) return null;
    let v = null; try { v = JSON.parse(raw); } catch { /* malformed */ }
    if (v && typeof v.t === "string" && SHAPE.test(v.t) && Number.isFinite(v.at) && now - v.at >= 0 && now - v.at <= MAX_AGE_MS) return v.t;
    remove(storage); return null;
  } catch { return fromUrl; }
}

/** Forget it after a FINAL answer from the portal (claimed, or refused). A temporary failure keeps it. NOT on sign-out: sign-up signs the person out until the e-mail is verified. */
export function clearInvite(storage) { remove(storage); }
