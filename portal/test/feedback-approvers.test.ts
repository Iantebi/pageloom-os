import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setApprovalNotifier, type ApprovalEvent } from "../src/feedback.js";
import { db, makeUser, resetAll, seedTenant, startServer } from "./helpers.js";

type U = { uid: string; token: string };
let api: Awaited<ReturnType<typeof startServer>>;
let owner: U, adminA: U, adminB: U, a1: U, a2: U, a3: U, off: U, cB: U;
const FB = (t: string) => `/api/tenants/${t}/sites/main/feedback`;
const code = (r: { body: any }) => r.body?.error?.code;
const approve = (u: U, t = "tA") => api.call(u.token, "POST", `${FB(t)}/approval`, { confirm: true, statementVersion: "2" });
const designate = (u: U, uids: string[], t = "tA") => api.call(u.token, "PUT", `${FB(t)}/approvers`, { uids });

beforeAll(async () => {
  await resetAll();
  await seedTenant("tA"); await seedTenant("tB");
  owner = await makeUser("owner", { role: "owner", tenantIds: [] });
  adminA = await makeUser("adminA", { role: "admin", tenantIds: ["tA"] });
  adminB = await makeUser("adminB", { role: "admin", tenantIds: ["tB"] });
  a1 = await makeUser("clientA1", { role: "client", tenantIds: ["tA"] });
  a2 = await makeUser("clientA2", { role: "client", tenantIds: ["tA"] });
  a3 = await makeUser("clientA3", { role: "client", tenantIds: ["tA"] });
  off = await makeUser("clientOff", { role: "client", tenantIds: ["tA"], disabled: true });
  cB = await makeUser("clientB", { role: "client", tenantIds: ["tB"] });
  api = await startServer();
  // tA: one completed round, ready for the final approval
  expect((await api.call(adminA.token, "POST", `${FB("tA")}/rounds`, { siteVersion: "v1" })).status).toBe(201);
  const loc = { page: "/", elementId: "hero", fingerprint: "sec:hero|h1|0|x", tag: "h1" };
  expect((await api.call(a1.token, "POST", `${FB("tA")}/rounds/1/items`, { type: "replace", locator: loc, comment: "Change", replacementText: "New" })).status).toBe(201);
  expect((await api.call(a1.token, "POST", `${FB("tA")}/rounds/1/submit`)).status).toBe(201);
  const items = (await api.call(adminA.token, "GET", `${FB("tA")}/rounds/1/items`)).body.data.items;
  expect((await api.call(adminA.token, "PUT", `${FB("tA")}/rounds/1/items/${items[0].id}/status`, { status: "done", note: "ok" })).status).toBeLessThan(300);
  expect((await api.call(adminA.token, "POST", `${FB("tA")}/rounds/1/complete`)).status).toBe(201);
});
afterAll(async () => { await api.close(); });

describe("who may approve", () => {
  it("with nobody designated, nobody can approve, and the screen data says so", async () => {
    expect(code(await approve(a1))).toBe("NO_APPROVER_SET");
    const fb = (await api.call(a1.token, "GET", FB("tA"))).body.data;
    expect(fb).toMatchObject({ approversSet: false, canApprove: false });
  });

  it("only the owner designates approvers; staff and clients cannot", async () => {
    expect(code(await designate(adminA, [a1.uid]))).toBe("FORBIDDEN");
    expect(code(await designate(a1, [a1.uid]))).toBe("FORBIDDEN"); // a client cannot make themselves approver
    expect((await db.doc("tenants/tA").get()).data()?.feedbackApprovers).toBeUndefined();
    expect((await designate(owner, [a1.uid])).status).toBe(200);
    expect((await db.doc("tenants/tA").get()).data()?.feedbackApprovers).toEqual([a1.uid]);
    expect((await db.collection("auditLog").where("action", "==", "feedback.approvers_set").get()).size).toBe(1);
  });

  it("only enabled client users of exactly this tenant, at most two, each once", async () => {
    expect(code(await designate(owner, [cB.uid]))).toBe("INVALID_APPROVER");       // another tenant's client
    expect(code(await designate(owner, [adminA.uid]))).toBe("INVALID_APPROVER");   // staff
    expect(code(await designate(owner, [owner.uid]))).toBe("INVALID_APPROVER");
    expect(code(await designate(owner, [off.uid]))).toBe("INVALID_APPROVER");      // disabled
    expect(code(await designate(owner, ["no-such-uid"]))).toBe("INVALID_APPROVER");
    expect(code(await designate(owner, [a1.uid, a1.uid]))).toBe("INVALID_APPROVER");
    expect(code(await designate(owner, [a1.uid, a2.uid, a3.uid]))).toBe("INVALID_REQUEST");
    expect((await api.call(owner.token, "PUT", `${FB("tA")}/approvers`, { uids: [a1.uid], extra: 1 })).status).toBe(400);
    expect((await db.doc("tenants/tA").get()).data()?.feedbackApprovers).toEqual([a1.uid]); // none of the bad calls changed anything
  });

  it("staff see the candidates and who is designated, scoped to their own tenant", async () => {
    const v = (await api.call(adminA.token, "GET", `${FB("tA")}/approvers`)).body.data;
    expect(v.max).toBe(2); expect(v.approvers).toEqual([a1.uid]);
    expect(v.candidates.map((c: any) => c.uid).sort()).toEqual([a1.uid, a2.uid, a3.uid].sort()); // not the disabled user, not tenant B
    expect(v.candidates.find((c: any) => c.uid === a1.uid)).toMatchObject({ email: "clienta1@example.test", approver: true });
    expect([403, 404]).toContain((await api.call(adminB.token, "GET", `${FB("tA")}/approvers`)).status);
    expect(code(await api.call(a1.token, "GET", `${FB("tA")}/approvers`))).toBe("FORBIDDEN");
  });

  it("a client who is not designated cannot approve; staff still cannot; the flags tell the screen", async () => {
    expect(code(await approve(a2))).toBe("NOT_AN_APPROVER");
    expect(code(await approve(adminA))).toBe("FORBIDDEN");
    expect(code(await approve(owner))).toBe("FORBIDDEN");
    expect((await api.call(a2.token, "GET", FB("tA"))).body.data).toMatchObject({ approversSet: true, canApprove: false });
    expect((await api.call(a1.token, "GET", FB("tA"))).body.data).toMatchObject({ approversSet: true, canApprove: true });
    expect((await api.call(adminA.token, "GET", FB("tA"))).body.data.canApprove).toBe(false);
    expect((await api.call(a1.token, "GET", `${FB("tA")}/export`)).body.data.approval).toBeNull(); // nothing was recorded
  });

  it("the designated approver approves; the record names them and stays valid; a failing notifier never breaks it", async () => {
    const events: ApprovalEvent[] = [];
    setApprovalNotifier(e => { events.push(e); throw new Error("mail down"); });
    expect((await approve(a1)).status).toBe(201);
    expect(events).toHaveLength(1); expect(events[0]).toMatchObject({ tenantId: "tA", siteId: "main", rounds: 1 });
    expect(Object.keys(events[0]!).sort()).toEqual(["at", "rounds", "siteId", "tenantId"]); // no names, emails or digests in the alert
    expect(JSON.stringify(events[0])).not.toContain("example.test");
    const e = (await api.call(adminA.token, "GET", `${FB("tA")}/export`)).body.data;
    expect(e.approval).toMatchObject({ approvedBy: a1.uid, approverEmail: "clienta1@example.test", role: "client", digestValid: true, roundsUnchangedSinceApproval: true });
    expect(code(await approve(a1))).toBe("ALREADY_APPROVED");
  });

  it("removing the approvers puts a site back to 'nobody can approve'", async () => {
    expect((await designate(owner, [cB.uid], "tB")).status).toBe(200);
    expect((await designate(owner, [], "tB")).status).toBe(200);
    expect((await db.doc("tenants/tB").get()).data()?.feedbackApprovers).toEqual([]);
    expect(code(await approve(cB, "tB"))).toBe("NO_APPROVER_SET");
  });
});
