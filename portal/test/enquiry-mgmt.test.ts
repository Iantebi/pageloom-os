import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runEnquiryRetention } from "../src/enquiry-retention.js";
import { db, makeUser, resetAll, seedTenant, startServer } from "./helpers.js";

type U = { uid: string; token: string };
let api: Awaited<ReturnType<typeof startServer>>;
let owner: U, adminA: U, adminB: U, cA: U, cB: U;
const code = (r: { body: any }) => r.body?.error?.code;
const E = (t: string) => `/api/tenants/${t}/enquiries`;
const day = (n: number) => new Date(Date.now() - n * 86400000).toISOString();
const add = async (t: string, o: Record<string, unknown>) => (await db.collection(`tenants/${t}/enquiries`).add({ name: "Dana Dummy", email: "dana@example.test", phone: "050-123-4567", occasion: "", guests: "", location: "", message: "hi", status: "new", createdAt: day(1), ipHash: "x", consentVersion: "dear-form-1", ...o })).id;
let a1 = "", a2 = "", a3 = "", a4 = "", b1 = "";

beforeAll(async () => {
  await resetAll();
  await seedTenant("tA"); await seedTenant("tB");
  owner = await makeUser("owner", { role: "owner", tenantIds: [] });
  adminA = await makeUser("adminA", { role: "admin", tenantIds: ["tA"] });
  adminB = await makeUser("adminB", { role: "admin", tenantIds: ["tB"] });
  cA = await makeUser("clientA", { role: "client", tenantIds: ["tA"] });
  cB = await makeUser("clientB", { role: "client", tenantIds: ["tB"] });
  api = await startServer();
  a1 = await add("tA", {}); a2 = await add("tA", { name: "Old Handled", email: "old@example.test", phone: "", status: "handled", createdAt: day(400) });
  a3 = await add("tA", { name: "Old New", email: "oldnew@example.test", phone: "", createdAt: day(400) });
  a4 = await add("tA", { name: "Old But Recently Handled", email: "rh@example.test", phone: "", status: "handled", createdAt: day(400), handledAt: day(10) });
  b1 = await add("tB", { email: "dana@example.test" });
});
afterAll(async () => { await api.close(); });

describe("handled flag", () => {
  it("any member of the tenant can mark handled and back; only that tenant", async () => {
    expect((await api.call(cA.token, "PUT", `${E("tA")}/${a1}/status`, { status: "handled" })).status).toBe(200);
    expect((await db.doc(`tenants/tA/enquiries/${a1}`).get()).data()?.status).toBe("handled");
    expect((await db.doc(`tenants/tA/enquiries/${a1}`).get()).data()?.handledAt).toEqual(expect.any(String));
    expect((await api.call(adminA.token, "PUT", `${E("tA")}/${a1}/status`, { status: "new" })).status).toBe(200);
    expect((await db.doc(`tenants/tA/enquiries/${a1}`).get()).data()?.handledAt).toBeNull();
    expect(code(await api.call(cA.token, "PUT", `${E("tA")}/${a1}/status`, { status: "bogus" }))).toBe("INVALID_REQUEST");
    // another tenant's user, and another tenant's enquiry id, are plain "not found"
    expect(code(await api.call(cB.token, "PUT", `${E("tA")}/${a1}/status`, { status: "handled" }))).toBe("NOT_FOUND");
    expect(code(await api.call(cA.token, "PUT", `${E("tA")}/${b1}/status`, { status: "handled" }))).toBe("NOT_FOUND");
    expect((await db.doc(`tenants/tB/enquiries/${b1}`).get()).data()?.status).toBe("new");
  });
});

describe("individual delete", () => {
  it("is staff only, needs explicit confirmation, is tenant-isolated and audit-logged without content", async () => {
    expect(code(await api.call(cA.token, "POST", `${E("tA")}/${a1}/delete`, { confirm: true }))).toBe("FORBIDDEN");
    expect(code(await api.call(adminA.token, "POST", `${E("tA")}/${a1}/delete`, {}))).toBe("INVALID_REQUEST");
    expect(code(await api.call(adminA.token, "POST", `${E("tA")}/${a1}/delete`, { confirm: false }))).toBe("INVALID_REQUEST");
    expect(code(await api.call(adminB.token, "POST", `${E("tA")}/${a1}/delete`, { confirm: true }))).toBe("NOT_FOUND");
    expect(code(await api.call(adminA.token, "POST", `${E("tA")}/${b1}/delete`, { confirm: true }))).toBe("NOT_FOUND"); // tenant B's id through tenant A's route
    expect((await db.doc(`tenants/tB/enquiries/${b1}`).get()).exists).toBe(true);
    const tmp = await add("tA", { name: "Delete Me" });
    expect((await api.call(adminA.token, "POST", `${E("tA")}/${tmp}/delete`, { confirm: true })).status).toBe(200);
    expect((await db.doc(`tenants/tA/enquiries/${tmp}`).get()).exists).toBe(false);
    expect(code(await api.call(adminA.token, "POST", `${E("tA")}/${tmp}/delete`, { confirm: true }))).toBe("NOT_FOUND");
    const log = (await db.collection("auditLog").where("action", "==", "enquiries.delete").where("outcome", "==", "allowed").get()).docs.map(d => JSON.stringify(d.data()));
    expect(log.length).toBeGreaterThan(0);
    expect(log.join("")).not.toContain("Delete Me");
    expect(log.join("")).not.toContain("example.test");
  });
});

describe("subject-access export", () => {
  it("returns one person's records from this tenant only, staff only", async () => {
    const r = await api.call(adminA.token, "GET", `${E("tA")}/export?email=DANA@example.test`);
    expect(r.status).toBe(200);
    expect(r.body.data).toMatchObject({ format: "pageloom-subject-export/1", tenantId: "tA", count: 1 });
    expect(r.body.data.records[0]).toMatchObject({ id: a1, consentVersion: "dear-form-1" });
    expect((await api.call(owner.token, "GET", `${E("tA")}/export?phone=0501234567`)).body.data.count).toBe(1);
    expect((await api.call(adminA.token, "GET", `${E("tA")}/export?email=nobody@example.test`)).body.data.count).toBe(0);
    expect(code(await api.call(adminA.token, "GET", `${E("tA")}/export`))).toBe("INVALID_REQUEST");
    expect(code(await api.call(cA.token, "GET", `${E("tA")}/export?email=dana@example.test`))).toBe("FORBIDDEN");
    expect(code(await api.call(adminB.token, "GET", `${E("tA")}/export?email=dana@example.test`))).toBe("NOT_FOUND");
  });
});

describe("manual retention", () => {
  it("is owner-only, dry-run first, needs an explicit period, handled-only by default, and counts per tenant", async () => {
    expect(code(await api.call(adminA.token, "POST", "/api/enquiries/retention", { olderThanDays: 365 }))).toBe("FORBIDDEN");
    expect(code(await api.call(owner.token, "POST", "/api/enquiries/retention", {}))).toBe("INVALID_REQUEST"); // no default period exists
    expect(code(await api.call(owner.token, "POST", "/api/enquiries/retention", { olderThanDays: 5 }))).toBe("INVALID_REQUEST");
    const dry = await api.call(owner.token, "POST", "/api/enquiries/retention", { olderThanDays: 365 });
    expect(dry.body.data).toMatchObject({ dryRun: true, handledOnly: true, count: 1, perTenant: [{ tenantId: "tA", count: 1 }] });
    expect((await db.doc(`tenants/tA/enquiries/${a2}`).get()).exists).toBe(true); // dry run deleted nothing
    const real = await api.call(owner.token, "POST", "/api/enquiries/retention", { olderThanDays: 365, dryRun: false, tenantId: "tB" });
    expect(real.body.data.count).toBe(0); // scoped to tenant B: tenant A untouched
    expect((await db.doc(`tenants/tA/enquiries/${a2}`).get()).exists).toBe(true);
    const done = await api.call(owner.token, "POST", "/api/enquiries/retention", { olderThanDays: 365, dryRun: false });
    expect(done.body.data.count).toBe(1);
    expect((await db.doc(`tenants/tA/enquiries/${a2}`).get()).exists).toBe(false); // old and handled: gone
    expect((await db.doc(`tenants/tA/enquiries/${a3}`).get()).exists).toBe(true); // old but never handled: kept
    expect((await db.doc(`tenants/tA/enquiries/${a1}`).get()).exists).toBe(true); // recent: kept
    expect((await db.doc(`tenants/tA/enquiries/${a4}`).get()).exists).toBe(true); // created long ago but handled 10 days ago: the clock restarts at the last handling
    const all = await runEnquiryRetention({ olderThanDays: 365, handledOnly: false });
    expect(all).toMatchObject({ dryRun: true, count: 1 });
    await expect(runEnquiryRetention({ olderThanDays: 3 })).rejects.toThrow();
  });
});
