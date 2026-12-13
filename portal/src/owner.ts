import { audit } from "./audit.js";
import { auth, db } from "./firebase.js";

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;
export interface OwnerResult { uid: string; createdUser: boolean; createdMember: boolean; setPasswordLink: string }

/**
 * Staff tool: makes ONE owner. Creates the sign-in identity (no password) and the owner membership, and returns a one-time
 * link with which the owner chooses their own password. Nothing is sent by e-mail, no password exists or is printed anywhere.
 * An existing membership is NEVER overwritten (it must be changed by hand, deliberately). The second factor is enrolled by the
 * owner at first sign-in; the server refuses owner requests without it.
 */
export async function createOwner(emailInput: string, continueUrl: string): Promise<OwnerResult> {
  const email = emailInput.trim().toLowerCase();
  if (!EMAIL.test(email)) throw new Error("not a valid e-mail address");
  let uid: string, createdUser = false;
  try { uid = (await auth.getUserByEmail(email)).uid; }
  catch (e) {
    if ((e as { code?: string }).code !== "auth/user-not-found") throw e;
    uid = (await auth.createUser({ email, emailVerified: true })).uid; createdUser = true;
  }
  const ref = db.doc(`members/${uid}`);
  let createdMember = false;
  try { await ref.create({ role: "owner", tenantIds: [] }); createdMember = true; }
  catch (e) {
    if ((e as { code?: number | string }).code !== 6 && (e as { code?: string }).code !== "already-exists") throw e;
    if ((await ref.get()).data()?.role !== "owner") throw new Error("this account already has a different membership; change it deliberately, not with this tool");
  }
  await audit({ actorUid: null, tenantId: null, action: "owner.create", outcome: "allowed", detail: { createdUser, createdMember } });
  const setPasswordLink = await auth.generatePasswordResetLink(email, { url: continueUrl });
  return { uid, createdUser, createdMember, setPasswordLink };
}
