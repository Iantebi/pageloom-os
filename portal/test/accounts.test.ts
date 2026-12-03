import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { exportAccounts, restoreAccounts } from "../src/accounts.js";
import { MemoryStore } from "../src/storage.js";
import { auth, db, makeUser, resetAll, seedTenant, startServer } from "./helpers.js";

type Api = Awaited<ReturnType<typeof startServer>>;
const loginOk = async (email: string, password = "Dummy-pass-123!") => (await fetch(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password, returnSecureToken: true }) })).ok;

describe("accounts (identity + membership) backup and restore", () => {
  let api: Api, store: MemoryStore, owner: { uid: string; token: string }, admin: { uid: string; token: string }, client: { uid: string; token: string };
  let backupId = "";
  beforeAll(async () => {
    await resetAll(); await seedTenant("tA");
    owner = await makeUser("o", { role: "owner", tenantIds: [] });
    admin = await makeUser("ad", { role: "admin", tenantIds: ["tA"] });
    client = await makeUser("c", { role: "client", tenantIds: ["tA"] });
    await auth.updateUser(client.uid, { displayName: "Client One" });
    store = new MemoryStore(); api = await startServer({ store });
  });
  afterAll(async () => { await api.close(); });

  it("only the owner can run it", async () => {
    for (const u of [admin, client]) {
      expect((await api.call(u.token, "POST", "/api/accounts/backup")).status).toBe(403);
      expect((await api.call(u.token, "POST", "/api/accounts/restore", { backupId: "x", confirm: "RESTORE ACCOUNTS" })).status).toBe(403);
    }
    const r = await api.call(owner.token, "POST", "/api/accounts/backup");
    expect(r.status).toBe(201); backupId = r.body.data.backupId;
  });

  it("the backup contains identities and roles but NO credentials of any kind", async () => {
    const text = (await store.get("backup", `_accounts/${backupId}.json`))!.toString();
    const f = JSON.parse(text);
    expect(f.users.map((u: any) => u.email).sort()).toEqual(["ad@example.test", "c@example.test", "o@example.test"]);
    expect(f.members.find((m: any) => m.uid === client.uid).data).toEqual({ role: "client", tenantIds: ["tA"] });
    // structural, not substring: random user ids can contain letter sequences like "mfa" by chance
    const keys: string[] = []; (function walk(x: unknown) { if (x && typeof x === "object") for (const [k, v] of Object.entries(x)) { keys.push(k); walk(v); } })(f);
    expect(keys.filter(k => /password|salt|hash|token|mfa|secret|factor|credential/i.test(k))).toEqual([]);
    expect(text).not.toContain("Dummy-pass");
    for (const u of f.users) expect(Object.keys(u).sort()).toEqual(["disabled", "displayName", "email", "emailVerified", "uid"]);
  });

  it("full disaster: restore recreates the same uids and roles, without passwords or MFA", async () => {
    await resetAll(); await seedTenant("tA"); // everything gone
    expect((await db.collection("members").get()).size).toBe(0);
    const r = await restoreAccounts(backupId, store); // operator path (no owner exists to call the API)
    expect(r).toMatchObject({ createdUsers: 3, skippedUsers: 0, createdMembers: 3, skippedMembers: 0 });
    expect(r.needPasswordReset.sort()).toEqual(["ad@example.test", "c@example.test", "o@example.test"]);
    const u = await auth.getUser(client.uid);
    expect(u.email).toBe("c@example.test"); expect(u.displayName).toBe("Client One"); expect(u.emailVerified).toBe(true);
    expect((await db.doc(`members/${client.uid}`).get()).data()).toEqual({ role: "client", tenantIds: ["tA"] });
    expect(await loginOk("c@example.test")).toBe(false); // old password is gone: a reset is required
    expect(u.multiFactor?.enrolledFactors ?? []).toEqual([]);
  });

  it("restore never overwrites: existing accounts keep their credentials, reduced roles stay reduced", async () => {
    await auth.updateUser(client.uid, { password: "New-pass-456!" });
    await db.doc(`members/${client.uid}`).set({ role: "client", tenantIds: [], disabled: true }); // later revoked
    const r = await restoreAccounts(backupId, store);
    expect(r).toMatchObject({ createdUsers: 0, skippedUsers: 3, createdMembers: 0, skippedMembers: 3 });
    expect(await loginOk("c@example.test", "New-pass-456!")).toBe(true);
    expect((await db.doc(`members/${client.uid}`).get()).data()).toEqual({ role: "client", tenantIds: [], disabled: true });
  });

  it("bad input is refused: wrong phrase, path-like or unknown ids", async () => {
    const o = await makeUser("o2", { role: "owner", tenantIds: [] });
    expect((await api.call(o.token, "POST", "/api/accounts/restore", { backupId, confirm: "restore accounts" })).body.error.code).toBe("CONFIRMATION_REQUIRED");
    expect((await api.call(o.token, "POST", "/api/accounts/restore", { backupId: "../x", confirm: "RESTORE ACCOUNTS" })).status).toBe(400);
    expect((await api.call(o.token, "POST", "/api/accounts/restore", { backupId: "a".repeat(8) + "-" + "b".repeat(4) + "-" + "c".repeat(4) + "-" + "d".repeat(4) + "-" + "e".repeat(12), confirm: "RESTORE ACCOUNTS" })).status).toBe(404);
    expect((await api.call(o.token, "POST", "/api/accounts/restore", { backupId, confirm: "RESTORE ACCOUNTS" })).status).toBe(200);
  });

  it("an accounts backup can never be read as a tenant backup", async () => {
    const id = await exportAccounts(store);
    const o = await makeUser("o3", { role: "owner", tenantIds: [] });
    expect((await api.call(o.token, "POST", "/api/tenants/_accounts/restore-backup", { backupId: id, confirm: "RESTORE _accounts" })).status).toBe(404);
  });
});
