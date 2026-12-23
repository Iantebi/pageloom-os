// Redeeming a personal invitation after sign-in. The portal's answer for a bad invitation (unknown, used, expired, another e-mail) is one 4xx that
// reveals nothing, and that stays final. A temporary failure (no connection, 5xx, 429) must NOT use the invitation up: the token is kept so the
// person can retry. The sign-in token is refreshed first so it carries the e-mail's current "verified" state (a token issued before the
// verification link was opened still says "not verified").
export const isTransient = e => !e || e.status === undefined || e.status >= 500 || e.status === 429 || e.status === 408;

/** -> { state: "claimed" } | { state: "rejected", code } (final, drop the token) | { state: "retry" } (temporary, keep the token). Throws only "UNAUTH". */
export async function redeemInvitation({ claim, refresh, sleep = ms => new Promise(r => setTimeout(r, ms)), attempts = 3 }) {
  for (let i = 1; i <= attempts; i++) {
    try { await refresh(); await claim(); return { state: "claimed" }; }
    catch (e) {
      if (e && e.message === "UNAUTH") throw e;
      if (!isTransient(e)) return { state: "rejected", code: e.code };
      if (i === attempts) return { state: "retry" };
      await sleep(400 * i);
    }
  }
  return { state: "retry" };
}
