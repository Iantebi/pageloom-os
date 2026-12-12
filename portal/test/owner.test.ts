import { beforeAll, describe, expect, it } from "vitest";
import { createOwner } from "../src/owner.js";
import { auth, db } from "../src/firebase.js";
import { resetAll } from "./helpers.js";

beforeAll(async () => { await resetAll(); });
const URL_ = "https://example.test/";

describe("createOwner (staff tool)", () => {
  it("creates an identity without a password, an owner membership, an audit entry and a one-time link", async () => {
    const r = await createOwner("  Owner.One@Example.test ", URL_);
    expect(r).toMatchObject({ createdUser: true, createdMember: true });
    expect(r.setPasswordLink).toMatch(/oobCode=/);
    const u = await auth.getUser(r.uid);
    expect(u.email).toBe("owner.one@example.test"); expect(u.passwordHash).toBeUndefined();
    expect((await db.doc(`members/${r.uid}`).get()).data()).toEqual({ role: "owner", tenantIds: [] });
    const logs = (await db.collection("auditLog").where("action", "==", "owner.create").get()).docs.map(d => d.data());
    expect(logs.length).toBe(1); expect(JSON.stringify(logs[0])).not.toContain("oobCode");
  });
  it("is idempotent and never overwrites an existing different membership", async () => {
    const again = await createOwner("owner.one@example.test", URL_);
    expect(again).toMatchObject({ createdUser: false, createdMember: false });
    const other = await auth.createUser({ email: "someone@example.test" });
    await db.doc(`members/${other.uid}`).set({ role: "client", tenantIds: ["t1"] });
    await expect(createOwner("someone@example.test", URL_)).rejects.toThrow(/different membership/);
    expect((await db.doc(`members/${other.uid}`).get()).data()).toEqual({ role: "client", tenantIds: ["t1"] });
  });
  it("rejects invalid addresses", async () => {
    for (const bad of ["", "no-at", "a@b", "a b@c.test"]) await expect(createOwner(bad, URL_)).rejects.toThrow();
  });
});
