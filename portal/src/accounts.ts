import { randomUUID } from "node:crypto";
import { ContentError } from "./content.js";
import { auth, db } from "./firebase.js";
import type { ObjectStore } from "./storage.js";

/**
 * Backup/restore of WHO can sign in and WHAT they may do (Auth identities + members/ docs), which the
 * per-tenant backup deliberately does not contain.
 *
 * Security decisions:
 *  - Only identity fields are exported (uid, email, flags, name). NEVER password hashes/salts, refresh
 *    tokens or MFA secrets: a leaked backup must not be usable to sign in or to break a second factor.
 *    Restored users therefore have no password and no MFA: each must go through password reset and re-enroll.
 *  - Restore only CREATES what is missing. It never overwrites an existing account or membership, so a
 *    restore can neither reset someone's credentials nor re-grant a role that was later reduced/revoked.
 *  - The same uid is kept, so memberships keep pointing at the right person.
 */
interface AccountsFile {
  id: string; createdAt: string;
  users: { uid: string; email: string | null; emailVerified: boolean; disabled: boolean; displayName: string | null }[];
  members: { uid: string; data: Record<string, unknown> }[];
}
const ID = /^[0-9a-f-]{36}$/;
const keyOf = (id: string) => `_accounts/${id}.json`; // leading underscore can never collide with a tenant id

export async function exportAccounts(store: ObjectStore): Promise<string> {
  const users: AccountsFile["users"] = [];
  let token: string | undefined;
  do {
    const page = await auth.listUsers(1000, token);
    for (const u of page.users) users.push({ uid: u.uid, email: u.email ?? null, emailVerified: u.emailVerified, disabled: u.disabled, displayName: u.displayName ?? null });
    token = page.pageToken;
  } while (token);
  const members = (await db.collection("members").get()).docs.map(d => ({ uid: d.id, data: d.data() }));
  const id = randomUUID();
  await store.put("backup", keyOf(id), Buffer.from(JSON.stringify({ id, createdAt: new Date().toISOString(), users, members } satisfies AccountsFile)), "application/json");
  return id;
}

export async function restoreAccounts(backupId: string, store: ObjectStore) {
  if (!ID.test(backupId)) throw new ContentError(400, "INVALID_BACKUP", "Invalid backup id");
  const raw = await store.get("backup", keyOf(backupId));
  if (!raw) throw new ContentError(404, "NOT_FOUND", "Backup not found");
  const file = JSON.parse(raw.toString("utf8")) as AccountsFile;
  const r = { createdUsers: 0, skippedUsers: 0, createdMembers: 0, skippedMembers: 0, needPasswordReset: [] as string[] };
  for (const u of file.users) {
    const exists = await auth.getUser(u.uid).then(() => true, () => false);
    if (exists) { r.skippedUsers++; continue; }
    await auth.createUser({ uid: u.uid, ...(u.email ? { email: u.email } : {}), emailVerified: u.emailVerified, disabled: u.disabled, ...(u.displayName ? { displayName: u.displayName } : {}) }); // no password, no MFA
    r.createdUsers++; if (u.email) r.needPasswordReset.push(u.email);
  }
  for (const m of file.members) {
    const ref = db.doc(`members/${m.uid}`);
    if ((await ref.get()).exists) { r.skippedMembers++; continue; }
    await ref.create(m.data); r.createdMembers++;
  }
  return r;
}
