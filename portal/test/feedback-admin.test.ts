import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setFeedbackNotifier, type RoundSubmittedEvent } from "../src/feedback.js";
import { db, makeUser, resetAll, seedTenant, startServer } from "./helpers.js";

type U = { uid: string; token: string };
let api: Awaited<ReturnType<typeof startServer>>;
let owner: U, adminA: U, adminB: U, cA: U, cB: U, stranger: U;
const FB = (t: string) => `/api/tenants/${t}/sites/main/feedback`;
const code = (r: { body: any }) => r.body?.error?.code;
const item = (comment = "fix this") => ({ type: "replace", locator: { page: "/", elementId: "hero-title", fingerprint: "body|h1|0|x", tag: "h1", textSnapshot: "Hello" }, comment, replacementText: "New" });
const events: RoundSubmittedEvent[] = [];

beforeAll(async () => {
  await resetAll();
  for (const t of ["tA", "tB", "tC"]) await seedTenant(t);
  await db.doc("tenants/tA/sites/main").set({ allowedOrigins: ["https://site-a.example.test"] }, { merge: true });
  owner = await makeUser("owner", { role: "owner", tenantIds: [] });
  adminA = await makeUser("adminA", { role: "admin", tenantIds: ["tA"] });
  adminB = await makeUser("adminB", { role: "admin", tenantIds: ["tB"] });
  cA = await makeUser("clientA", { role: "client", tenantIds: ["tA"] });
  await db.doc("tenants/tA").update({ feedbackApprovers: [cA.uid] }); // the owner has designated this client as approver
  cB = await makeUser("clientB", { role: "client", tenantIds: ["tB"] });
  stranger = await makeUser("stranger", null);
  setFeedbackNotifier(e => { events.push(e); });
  api = await startServer();
});
afterAll(async () => { setFeedbackNotifier(e => { console.log(JSON.stringify({ severity: "NOTICE", event: "feedback.round_submitted", ...e })); }); await api.close(); });

describe("notification on submit", () => {
  it("fires once per submitted round with tenant, site, round and item count; a failing notifier never breaks the submit", async () => {
    expect((await api.call(adminA.token, "POST", `${FB("tA")}/rounds`, { siteVersion: "v1" })).status).toBe(201);
    expect((await api.call(cA.token, "POST", `${FB("tA")}/rounds/1/items`, item())).status).toBe(201);
    expect((await api.call(cA.token, "POST", `${FB("tA")}/rounds/1/items`, item("second"))).status).toBe(201);
    expect(events).toHaveLength(0); // nothing before submit
    expect((await api.call(cA.token, "POST", `${FB("tA")}/rounds/1/submit`)).status).toBe(201);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ tenantId: "tA", siteId: "main", round: 1, items: 2 });
    // tenant B with a notifier that throws
    setFeedbackNotifier(() => { throw new Error("mail down"); });
    expect((await api.call(adminB.token, "POST", `${FB("tB")}/rounds`, { siteVersion: "v1" })).status).toBe(201);
    expect((await api.call(cB.token, "POST", `${FB("tB")}/rounds/1/items`, item())).status).toBe(201);
    expect((await api.call(cB.token, "POST", `${FB("tB")}/rounds/1/submit`)).status).toBe(201);
    setFeedbackNotifier(e => { events.push(e); });
  });
  it("the feedback state tells the client which site addresses are registered for review", async () => {
    expect((await api.call(cA.token, "GET", FB("tA"))).body.data.reviewOrigins).toEqual(["https://site-a.example.test"]);
  });
});

describe("staff dashboard overview", () => {
  it("clients and strangers are refused", async () => {
    expect(code(await api.call(cA.token, "GET", "/api/feedback/overview"))).toBe("FORBIDDEN");
    expect((await api.call(stranger.token, "GET", "/api/feedback/overview")).status).toBe(403);
    expect((await api.call(null, "GET", "/api/feedback/overview")).status).toBe(401);
  });
  it("staff see only their own tenants; the owner sees all; waiting-for-PageLoom comes first with progress", async () => {
    const a = (await api.call(adminA.token, "GET", "/api/feedback/overview")).body.data;
    expect(a.map((x: any) => x.tenantId)).toEqual(["tA"]);
    expect(a[0]).toMatchObject({ attention: "needs_pageloom", roundsOpened: 1, maxRounds: 2, approved: false, latest: { number: 1, status: "submitted", items: 2, resolved: 0 } });
    expect((await api.call(adminB.token, "GET", "/api/feedback/overview")).body.data.map((x: any) => x.tenantId)).toEqual(["tB"]);
    const all = (await api.call(owner.token, "GET", "/api/feedback/overview")).body.data;
    expect(all.map((x: any) => x.tenantId).sort()).toEqual(["tA", "tB"]); // tC never opened a round
  });
  it("a review token cannot reach it", async () => {
    await db.doc("tenants/tB/sites/main").set({ allowedOrigins: ["https://site-b.example.test"] }, { merge: true });
    const m = await api.call(cB.token, "POST", `${FB("tB")}/review-session`, { origin: "https://site-b.example.test" });
    expect(m.status).toBe(201);
    const r = await api.call(m.body.data.token, "GET", "/api/feedback/overview", undefined, { origin: "https://site-b.example.test" });
    expect(r.status).toBe(401);
  });
});

describe("the documented record (export) and final approval", () => {
  let items: any[];
  it("is closed to outsiders and other tenants", async () => {
    expect((await api.call(cB.token, "GET", `${FB("tA")}/export`)).status).toBe(404);
    expect((await api.call(adminB.token, "GET", `${FB("tA")}/export`)).status).toBe(404);
    expect((await api.call(stranger.token, "GET", `${FB("tA")}/export`)).status).toBe(403);
    expect((await api.call(adminA.token, "GET", `${FB("tC")}/export`)).status).toBe(404);
  });
  it("lists location, text and statuses; hashes verify", async () => {
    items = (await api.call(adminA.token, "GET", `${FB("tA")}/rounds/1/items`)).body.data.items;
    for (const [i, it] of items.entries()) expect((await api.call(adminA.token, "PUT", `${FB("tA")}/rounds/1/items/${it.id}/status`, i === 0 ? { status: "done", note: "changed" } : { status: "out_of_scope", note: "not in scope" })).status).toBe(200);
    const e = (await api.call(cA.token, "GET", `${FB("tA")}/export`)).body.data;
    expect(e).toMatchObject({ format: "pageloom-feedback-record/1", tenantId: "tA", siteId: "main", approval: null });
    const r = e.rounds[0];
    expect(r).toMatchObject({ number: 1, status: "in_progress", itemsUnchanged: true });
    expect(r.items[0]).toMatchObject({ number: 1, type: "replace", comment: "fix this", replacementText: "New", adminStatus: "done", adminNote: "changed" });
    expect(r.items[0].locator).toMatchObject({ page: "/", elementId: "hero-title", tag: "h1" });
    expect(r.items[1].adminStatus).toBe("out_of_scope");
  });
  it("overview moves to 'awaiting next round' after completion, then 'approved' after the client approves", async () => {
    expect((await api.call(adminA.token, "POST", `${FB("tA")}/rounds/1/complete`)).status).toBe(201);
    expect((await api.call(adminA.token, "GET", "/api/feedback/overview")).body.data[0].attention).toBe("awaiting_next_round");
    const early = await api.call(cA.token, "POST", `${FB("tA")}/publish-authorization`, { confirm: true, statementVersion: "1" });
    expect([early.status, early.body.error?.code]).toEqual([409, "NOT_APPROVED"]); // publishing can never be authorized before the website is approved
    expect((await api.call(cA.token, "POST", `${FB("tA")}/approval`, { confirm: true, statementVersion: "2" })).status).toBe(201);
    expect((await api.call(adminA.token, "GET", "/api/feedback/overview")).body.data[0]).toMatchObject({ attention: "approved", approved: true });
  });
  it("approval keeps the exact text, website version and revision history; publishing is a separate, later, create-only authorization", async () => {
    const e0 = (await api.call(adminA.token, "GET", `${FB("tA")}/export`)).body.data;
    expect(e0.approval.statement.en).toContain("does not authorize publishing");
    expect(e0.approval.statement.en).toContain("PageLoom remains responsible");
    expect(e0.approval.siteVersion).toBe(e0.rounds[0].siteVersion);
    expect(e0.approval.revisionHistory).toHaveLength(1);
    expect(e0.approval.revisionHistory[0]).toMatchObject({ number: 1, siteVersion: e0.rounds[0].siteVersion });
    expect(e0.approval.revisionHistory[0].submittedAt).not.toBe("");
    expect(e0.approval.approverEmail).toBeTruthy();
    expect(e0.publishAuthorization).toBeNull(); // approval alone never authorizes publishing
    expect((await api.call(adminA.token, "POST", `${FB("tA")}/publish-authorization`, { confirm: true, statementVersion: "1" })).status).toBe(403); // staff cannot
    expect((await api.call(cA.token, "POST", `${FB("tA")}/publish-authorization`, { confirm: true, statementVersion: "2" })).status).toBe(400); // wrong wording version
    expect((await api.call(cA.token, "POST", `${FB("tA")}/publish-authorization`, { confirm: false, statementVersion: "1" })).status).toBe(400);
    expect((await api.call(cA.token, "POST", `${FB("tA")}/publish-authorization`, { confirm: true, statementVersion: "1" })).status).toBe(201);
    const again = await api.call(cA.token, "POST", `${FB("tA")}/publish-authorization`, { confirm: true, statementVersion: "1" });
    expect([again.status, again.body.error?.code]).toEqual([409, "ALREADY_AUTHORIZED"]);
    const e = (await api.call(adminA.token, "GET", `${FB("tA")}/export`)).body.data;
    expect(e.publishAuthorization).toMatchObject({ authorizedBy: cA.uid, statementVersion: "1", matchesApproval: true, siteVersion: e0.approval.siteVersion });
    expect(e.publishAuthorization.statement.en).toContain("authorize PageLoom to connect the domain and publish");
    expect(e.publishAuthorization.approvalDigest).toBe(e.approval.digest);
    expect((await api.call(cA.token, "GET", FB("tA"))).body.data.publishAuthorization).toHaveProperty("authorizedAt");
  });
  it("the approval record carries the statement and proves it is intact; tampering is detected", async () => {
    const e = (await api.call(adminA.token, "GET", `${FB("tA")}/export`)).body.data;
    expect(e.approval).toMatchObject({ role: "client", statementVersion: "2", digestValid: true, roundsUnchangedSinceApproval: true });
    expect(e.approval.statement.he.length).toBeGreaterThan(20); expect(e.approval.statement.en).toContain("approve");
    expect(e.approval.approvedBy).toBe(cA.uid);
    // someone edits an item behind the API's back
    await db.doc(`tenants/tA/feedback/main/rounds/1/items/${items[0].id}`).update({ revision: 99 });
    const t = (await api.call(adminA.token, "GET", `${FB("tA")}/export`)).body.data;
    expect(t.rounds[0].itemsUnchanged).toBe(false); expect(t.approval.roundsUnchangedSinceApproval).toBe(false);
    // ... or edits the approval record itself
    await db.doc("tenants/tA/feedback/main/approval/final").update({ approvedAt: "2020-01-01T00:00:00.000Z", rounds: [{ number: 1, itemsHash: "x" }] });
    expect((await api.call(adminA.token, "GET", `${FB("tA")}/export`)).body.data.approval.digestValid).toBe(false);
  });
});
