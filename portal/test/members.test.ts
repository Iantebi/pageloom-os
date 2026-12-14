import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auth, db, makeUser, resetAll, seedTenant, signIn, startServer } from "./helpers.js";

type U = { uid: string; token: string };
let api: Awaited<ReturnType<typeof startServer>>;
let owner: U, adminA: U, adminB: U, c1: U, c2: U, cB: U;
const code = (r: { body: any }) => r.body?.error?.code;
const FB = "/api/tenants/tA/sites/main/feedback";
const M = (t: string, uid: string) => `/api/tenants/${t}/members/${uid}`;

beforeAll(async () => {
  await resetAll();
  await seedTenant("tA"); await seedTenant("tB");
  owner = await makeUser("owner", { role: "owner", tenantIds: [] });
  adminA = await makeUser("adminA", { role: "admin", tenantIds: ["tA"] });
  adminB = await makeUser("adminB", { role: "admin", tenantIds: ["tB"] });
  c1 = await makeUser("client1", { role: "client", tenantIds: ["tA"] });
  c2 = await makeUser("client2", { role: "client", tenantIds: ["tA"] });
  cB = await makeUser("clientB", { role: "client", tenantIds: ["tB"] });
  await auth.updateUser(c1.uid, { displayName: "Dana Dummy" });
  api = await startServer();
  // a completed round and a final approval by client 1 (dummy data), so there is evidence to preserve
  expect((await api.call(owner.token, "PUT", `${FB}/approvers`, { uids: [c1.uid] })).status).toBe(200);
  expect((await api.call(adminA.token, "POST", `${FB}/rounds`, { siteVersion: "v1" })).status).toBe(201);
  const loc = { page: "/", elementId: "hero", fingerprint: "sec:hero|h1|0|x", tag: "h1" };
  expect((await api.call(c1.token, "POST", `${FB}/rounds/1/items`, { type: "replace", locator: loc, comment: "Change", replacementText: "New" })).status).toBe(201);
  expect((await api.call(c1.token, "POST", `${FB}/rounds/1/submit`)).status).toBe(201);
  const items = (await api.call(adminA.token, "GET", `${FB}/rounds/1/items`)).body.data.items;
  expect((await api.call(adminA.token, "PUT", `${FB}/rounds/1/items/${items[0].id}/status`, { status: "done" })).status).toBe(200);
  expect((await api.call(adminA.token, "POST", `${FB}/rounds/1/complete`)).status).toBe(201);
  expect((await api.call(c1.token, "POST", `${FB}/approval`, { confirm: true, statementVersion: "2" })).status).toBe(201);
});
afterAll(async () => { await api.close(); });

describe("disable and enable", () => {
  it("staff can disable a client of their own tenant; it blocks sign-in use at once; never staff, self or other tenants", async () => {
    expect(code(await api.call(c2.token, "PUT", `${M("tA", c1.uid)}/disabled`, { disabled: true }))).toBe("FORBIDDEN");
    expect(code(await api.call(adminB.token, "PUT", `${M("tA", c1.uid)}/disabled`, { disabled: true }))).toBe("NOT_FOUND");
    expect(code(await api.call(adminA.token, "PUT", `${M("tA", cB.uid)}/disabled`, { disabled: true }))).toBe("NOT_FOUND"); // a client of another tenant
    expect(code(await api.call(owner.token, "PUT", `${M("tA", adminA.uid)}/disabled`, { disabled: true }))).toBe("NOT_FOUND"); // staff are not clients
    expect(code(await api.call(adminA.token, "PUT", `${M("tA", c2.uid)}/disabled`, { disabled: "yes" }))).toBe("INVALID_REQUEST");
    expect((await api.call(adminA.token, "PUT", `${M("tA", c2.uid)}/disabled`, { disabled: true })).body.data).toMatchObject({ disabled: true });
    expect(["UNAUTHENTICATED", "ACCOUNT_DISABLED"]).toContain(code(await api.call(c2.token, "GET", `/api/tenants/tA/enquiries`))); // the old session is dead at once (tokens revoked)
    expect((await db.doc(`members/${cB.uid}`).get()).data()?.disabled).toBeUndefined();
    expect((await api.call(adminA.token, "PUT", `${M("tA", c2.uid)}/disabled`, { disabled: false })).status).toBe(200);
    expect((await db.doc(`members/${c2.uid}`).get()).data()?.disabled).toBe(false);
    c2.token = await signIn("client2@example.test"); // after enabling, a fresh sign-in works
    expect((await api.call(c2.token, "GET", `/api/tenants/tA/enquiries`)).status).toBe(200);
  });
});

describe("erasure request and erase", () => {
  it("a client can only ask for their own erasure; staff can ask for any client of the tenant", async () => {
    expect(code(await api.call(c2.token, "POST", `${M("tA", c1.uid)}/erasure-request`))).toBe("NOT_FOUND");
    expect(code(await api.call(adminB.token, "POST", `${M("tA", c1.uid)}/erasure-request`))).toBe("NOT_FOUND");
    expect((await api.call(c1.token, "POST", `${M("tA", c1.uid)}/erasure-request`)).status).toBe(201);
    expect(code(await api.call(c1.token, "POST", `${M("tA", c1.uid)}/erasure-request`))).toBe("ALREADY_REQUESTED");
    const doc = (await db.doc(`tenants/tA/erasureRequests/${c1.uid}`).get()).data()!;
    expect(Object.keys(doc).sort()).toEqual(["requestedAt", "requestedBy", "status", "uid"]); // no email or name stored
  });
  it("erase is owner-only, needs confirmation and an open request, keeps the approval evidence valid, and removes the account", async () => {
    expect(code(await api.call(adminA.token, "POST", `${M("tA", c1.uid)}/erase`, { confirm: true }))).toBe("FORBIDDEN");
    expect(code(await api.call(owner.token, "POST", `${M("tA", c1.uid)}/erase`, {}))).toBe("INVALID_REQUEST");
    expect(code(await api.call(owner.token, "POST", `${M("tA", c2.uid)}/erase`, { confirm: true }))).toBe("NO_OPEN_REQUEST");
    expect(code(await api.call(owner.token, "POST", `${M("tA", cB.uid)}/erase`, { confirm: true }))).toBe("NOT_FOUND");
    const before = (await api.call(adminA.token, "GET", `${FB}/export`)).body.data.approval;
    expect(before).toMatchObject({ digestValid: true, approverName: "Dana Dummy" });
    const r = await api.call(owner.token, "POST", `${M("tA", c1.uid)}/erase`, { confirm: true });
    expect(r.status).toBe(200);
    expect(r.body.data.retained.join(" ")).toContain("approval");
    expect((await db.doc(`members/${c1.uid}`).get()).exists).toBe(false);
    await expect(auth.getUser(c1.uid)).rejects.toThrow();
    expect((await db.doc("tenants/tA").get()).data()?.feedbackApprovers).toEqual([]);
    expect((await db.doc(`tenants/tA/erasureRequests/${c1.uid}`).get()).data()).toMatchObject({ status: "erased" });
    // evidence preserved: the signed record still verifies and still names who approved
    const after = (await api.call(adminA.token, "GET", `${FB}/export`)).body.data.approval;
    expect(after).toMatchObject({ digestValid: true, approverName: "Dana Dummy", roundsUnchangedSinceApproval: true, digest: before.digest });
    expect(code(await api.call(owner.token, "POST", `${M("tA", c1.uid)}/erase`, { confirm: true }))).toBe("NOT_FOUND");
    // the other client in the tenant and the other tenant are untouched
    expect((await db.doc(`members/${c2.uid}`).get()).exists).toBe(true);
    expect((await db.doc(`members/${cB.uid}`).get()).exists).toBe(true);
  });
});
