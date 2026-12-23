// Sign-in layer. Two modes, chosen by the server (/config.json):
//   "firebase": real Firebase Auth / Identity Platform via the locally bundled SDK (production + emulator demo)
//   "dev":      emulator-only password route used by the automated tests
// Tokens live in memory only: the SDK is initialised with inMemoryPersistence, so no browser storage is used.
let mode = "none", fb = null, auth = null, devToken = null;

export async function init() {
  const cfg = await (await fetch("/config.json", { cache: "no-store" })).json();
  mode = cfg.mode;
  if (mode === "firebase") {
    fb = await import("/vendor/firebase-auth.js");
    auth = fb.initializeAuth(fb.initializeApp(cfg.firebase), { persistence: fb.inMemoryPersistence });
    if (cfg.emulator) fb.connectAuthEmulator(auth, cfg.emulator, { disableWarnings: true });
  }
  return mode;
}
export const getMode = () => mode;

export async function signIn(email, password) {
  if (mode === "dev") {
    const r = await fetch("/dev/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password }) });
    if (!r.ok) throw new Error("LOGIN");
    devToken = (await r.json()).idToken; return { status: "ok" };
  }
  try { await fb.signInWithEmailAndPassword(auth, email, password); return { status: "ok" }; }
  catch (e) { if (e && e.code === "auth/multi-factor-auth-required") return { status: "mfa", resolver: fb.getMultiFactorResolver(auth, e) }; throw e; }
}
export async function completeMfa(resolver, code) {
  const hint = resolver.hints.find(h => h.factorId === "totp");
  if (!hint) throw new Error("NO_TOTP");
  await resolver.resolveSignIn(fb.TotpMultiFactorGenerator.assertionForSignIn(hint.uid, code));
}
export async function getToken() {
  if (mode === "dev") return devToken;
  return auth && auth.currentUser ? auth.currentUser.getIdToken() : null; // the SDK refreshes it when needed
}
/** A fresh ID token that reflects the account's current state (e-mail verified since sign-in). Never throws away the session. */
export async function refreshToken() {
  if (mode === "dev") return devToken;
  if (!auth || !auth.currentUser) return null;
  await auth.currentUser.reload(); return auth.currentUser.getIdToken(true);
}
export async function logout() { devToken = null; if (auth) await fb.signOut(auth); }

export async function startTotpEnrollment() {
  const user = auth.currentUser, session = await fb.multiFactor(user).getSession();
  const secret = await fb.TotpMultiFactorGenerator.generateSecret(session);
  return { secret, key: secret.secretKey, uri: secret.generateQrCodeUrl(user.email, "PageLoom") };
}
export async function finishTotpEnrollment(secret, code) {
  await fb.multiFactor(auth.currentUser).enroll(fb.TotpMultiFactorGenerator.assertionForEnrollment(secret, code), "Authenticator");
}
export async function resetPassword(email) { await fb.sendPasswordResetEmail(auth, email); }
export async function signUp(email, password) {
  let cred;
  try { cred = await fb.createUserWithEmailAndPassword(auth, email, password); }
  catch (e) {
    // The account already exists (for example the first verification email never arrived): prove ownership with the password, then resend. Never bypasses verification.
    if (!e || e.code !== "auth/email-already-in-use") throw e;
    cred = await fb.signInWithEmailAndPassword(auth, email, password);
    if (cred.user.emailVerified) { await fb.signOut(auth); const x = new Error("exists"); x.code = "portal/verified"; throw x; }
  }
  await fb.sendEmailVerification(cred.user); await fb.signOut(auth);
}
