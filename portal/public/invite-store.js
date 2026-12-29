// Keeps a personal invitation across a page refresh, the e-mail-verification round trip and a sign-in redirect, in this browser (localStorage: it survives
// a new tab, is never sent anywhere, and the token is still stripped from the address bar at once). Safe to keep: the invitation is single use, expires,
// and only works for the invited e-mail after that e-mail is verified. It is removed as soon as the portal gives a final answer.
const KEY = "pl_invite", SHAPE = /^[A-Za-z0-9_-]{20,100}$/;

/** The token from the address (and remembered), else the one remembered for this tab. null when there is none or it is malformed. */
export function loadInvite(search, storage) {
  let fromUrl = null;
  try { fromUrl = new URLSearchParams(search || "").get("invite"); } catch { /* ignore */ }
  try {
    if (fromUrl && SHAPE.test(fromUrl)) { storage.setItem(KEY, fromUrl); return fromUrl; }
    const kept = storage.getItem(KEY);
    return kept && SHAPE.test(kept) ? kept : null;
  } catch { return fromUrl && SHAPE.test(fromUrl) ? fromUrl : null; }
}

/** Forget it after a FINAL answer from the portal (claimed, or refused). A temporary failure keeps it. NOT on sign-out: sign-up signs the person out until the e-mail is verified. */
export function clearInvite(storage) { try { storage.removeItem(KEY); } catch { /* ignore */ } }
