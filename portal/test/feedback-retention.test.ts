import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runRetention, RETENTION } from "../src/feedback-retention.js";
import { MemoryStore, testMarkerScanner } from "../src/storage.js";
import { db, makeUser, resetAll, seedTenant, startServer } from "./helpers.js";

type U = { uid: string; token: string };
let api: Awaited<ReturnType<typeof startServer>>, store: MemoryStore;
let owner: U, admin: U, adminB: U, cA: U, cB: U, cC: U, cD: U;
const FB = (t: string) => `/api/tenants/${t}/sites/main/feedback`;
const code = (r: { body: any }) => r.body?.error?.code;
const DAY = 86_400_000, t0 = Date.now();
const at = (days: number) => new Date(t0 + days * DAY);
const png = () => sharp({ create: { width: 64, height: 48, channels: 3, background: "#3366cc" } }).png().toBuffer();
const assetId: Record<string, string> = {};
const item = (att: string) => ({ type: "add", locator: { page: "/", elementId: "hero", fingerprint: "sec:hero|h1|0|x", tag: "h1" }, comment: "Use this picture", attachments: [att] });
const hasBytes = async (t: string) => (await store.get("clean", `${t}/${assetId[t]}.webp`)) !== null;
const asset = async (t: string) => (await db.doc(`tenants/${t}/assets/${assetId[t]}`).get()).data()!;

/** A submitted round with one item carrying one clean attachment, exactly as a client would produce it. */
async function submittedReview(t: string, client: U) {
  expect((await api.call(admin.token, "POST", `${FB(t)}/rounds`, { siteVersion: "v1" })).status).toBe(201);
  const bytes = await png(), A = `${FB(t)}/attachments`;
  const id = (await api.call(client.token, "POST", A, { size: bytes.length })).body.data.assetId;
  await api.raw(client.token, "PUT", `${A}/${id}/blob`, bytes);
  expect((await api.call(client.token, "POST", `${A}/${id}/finalize`)).body.data.status).toBe("clean");
  expect((await api.call(client.token, "POST", `${FB(t)}/rounds/1/items`, item(id))).status).toBe(201);
  expect((await api.call(client.token, "POST", `${FB(t)}/rounds/1/submit`)).status).toBe(201);
  assetId[t] = id;
}

beforeAll(async () => {
  await resetAll();
  for (const t of ["tA", "tB", "tC", "tD"]) await seedTenant(t);
  owner = await makeUser("owner", { role: "owner", tenantIds: [] });
  admin = await makeUser("admin", { role: "admin", tenantIds: ["tA", "tB", "tC", "tD"] });
  adminB = await makeUser("adminB", { role: "admin", tenantIds: ["tB"] });
  cA = await makeUser("clientA", { role: "client", tenantIds: ["tA"] });
  await db.doc("tenants/tA").update({ feedbackApprovers: [cA.uid] }); // the owner has designated this client as approver
  cB = await makeUser("clientB", { role: "client", tenantIds: ["tB"] });
  cC = await makeUser("clientC", { role: "client", tenantIds: ["tC"] });
  cD = await makeUser("clientD", { role: "client", tenantIds: ["tD"] });
  store = new MemoryStore(); api = await startServer({ store, scanner: testMarkerScanner });
  await submittedReview("tA", cA); await submittedReview("tB", cB); await submittedReview("tC", cC);
  // tA goes through the real completion and approval flow, so the export proves the record stays valid after a purge
  const items = (await api.call(admin.token, "GET", `${FB("tA")}/rounds/1/items`)).body.data.items;
  for (const it of items) expect((await api.call(admin.token, "PUT", `${FB("tA")}/rounds/1/items/${it.id}/status`, { status: "done", note: "ok" })).status).toBeLessThan(300);
  expect((await api.call(admin.token, "POST", `${FB("tA")}/rounds/1/complete`)).status).toBe(201);
  expect((await api.call(cA.token, "POST", `${FB("tA")}/approval`, { confirm: true, statementVersion: "2" })).status).toBe(201);
});
afterAll(async () => { await api.close(); });

describe("feedback attachment retention", () => {
  it("the policy is 12 months after approval and 90 days when never approved", () => {
    expect(RETENTION).toEqual({ afterApprovalDays: 365, abandonedDays: 90 });
  });

  it("nothing is due on day 0, and a dry run never deletes", async () => {
    expect((await runRetention(store, "t", { now: at(0), dryRun: false })).results).toEqual([]);
    const dry = await runRetention(store, "t", { now: at(91), dryRun: true });
    expect(dry.dryRun).toBe(true);
    expect(dry.results.map(r => `${r.tenantId}:${r.reason}:${r.files}`).sort()).toEqual(["tB:abandoned:1", "tC:abandoned:1"]); // tA is approved: its own clock
    for (const t of ["tA", "tB", "tC"]) { expect(await hasBytes(t)).toBe(true); expect((await asset(t)).status).toBe("clean"); }
  });

  it("an approved site keeps its files until 365 days after approval, however old the last activity is", async () => {
    const r = await runRetention(store, "t", { now: at(364), dryRun: true }); // dry: the abandoned sites are already due at this date
    expect(r.results.some(x => x.tenantId === "tA")).toBe(false);
    expect(await hasBytes("tA")).toBe(true); expect((await asset("tA")).status).toBe("clean");
  });

  it("abandoned reviews are purged after 90 days: file gone, record kept with reason", async () => {
    expect((await runRetention(store, "retention-test", { now: at(89), dryRun: false })).results.filter(r => r.tenantId === "tB")).toEqual([]);
    const done = await runRetention(store, "retention-test", { now: at(91), dryRun: false });
    expect(done.results.find(r => r.tenantId === "tB")).toMatchObject({ reason: "abandoned", files: 1, dryRun: false });
    expect(await hasBytes("tB")).toBe(false);
    expect(await asset("tB")).toMatchObject({ status: "purged", priorStatus: "clean", purgedReason: "abandoned", purgedBy: "retention-test" });
    expect(await hasBytes("tA")).toBe(true); // approved site untouched
    expect((await api.raw(cB.token, "GET", `${FB("tB")}/attachments/${assetId.tB}/file`, null)).status).toBe(404);
  });

  it("an approved site is purged 365 days after approval; the record, hashes and a repeat run are unaffected", async () => {
    const ex0 = await api.call(admin.token, "GET", `${FB("tA")}/export`); expect([ex0.status, JSON.stringify(ex0.body).slice(0, 200)]).toEqual([200, expect.anything()]);
    const before = ex0.body.data;
    expect(before.rounds[0].itemsUnchanged).toBe(true);
    const done = await runRetention(store, "retention-test", { now: at(366), dryRun: false });
    expect(done.results.find(r => r.tenantId === "tA")).toMatchObject({ reason: "retention_after_approval", files: 1 });
    expect(await hasBytes("tA")).toBe(false);
    const after = (await api.call(admin.token, "GET", `${FB("tA")}/export`)).body.data;
    expect(after.rounds[0].itemsHash).toBe(before.rounds[0].itemsHash);
    expect(after.rounds[0].itemsUnchanged).toBe(true); // hashes cover attachment ids, not bytes
    expect(after.approval).toMatchObject({ digestValid: true, roundsUnchangedSinceApproval: true });
    expect(after.rounds[0].items[0].comment).toBe("Use this picture");
    expect(after.rounds[0].items[0].attachments[0]).toMatchObject({ assetId: assetId.tA, status: "purged", purgedReason: "retention_after_approval" });
    expect(after.rounds[0].items[0].attachments[0].purgedAt).toEqual(expect.any(String));
    expect((await runRetention(store, "retention-test", { now: at(400), dryRun: false })).results.filter(r => r.tenantId !== "tC")).toEqual([]); // nothing left to do
  });

  it("deleting an already purged attachment keeps its purge record", async () => {
    const r = await api.call(cA.token, "DELETE", `${FB("tA")}/attachments/${assetId.tA}`);
    expect(r.body.data.status).toBe("purged"); expect((await asset("tA")).purgedReason).toBe("retention_after_approval");
  });

  it("staff can purge one site on request; clients and other tenants' staff cannot", async () => {
    await submittedReview("tD", cD); // fresh, so the earlier time-travelling runs never saw it
    expect(code(await api.call(cD.token, "POST", `${FB("tD")}/attachments/purge`, {}))).toBe("FORBIDDEN");
    expect([403, 404]).toContain((await api.call(adminB.token, "POST", `${FB("tD")}/attachments/purge`, {})).status);
    expect(await hasBytes("tD")).toBe(true);
    const dry = await api.call(admin.token, "POST", `${FB("tD")}/attachments/purge`, { dryRun: true });
    expect(dry.body.data).toMatchObject({ files: 1, dryRun: true }); expect(await hasBytes("tD")).toBe(true);
    const real = await api.call(admin.token, "POST", `${FB("tD")}/attachments/purge`, {});
    expect(real.body.data).toMatchObject({ files: 1, dryRun: false, reason: "client_request" });
    expect(await hasBytes("tD")).toBe(false);
    expect(await asset("tD")).toMatchObject({ status: "purged", purgedReason: "client_request" });
    expect((await db.collection("auditLog").where("action", "==", "feedback.attachments_purged").get()).size).toBe(1);
  });

  it("the cross-site retention run is owner only and reports by default", async () => {
    expect(code(await api.call(admin.token, "POST", "/api/feedback/retention", {}))).toBe("FORBIDDEN");
    expect(code(await api.call(cA.token, "POST", "/api/feedback/retention", {}))).toBe("FORBIDDEN");
    const r = await api.call(owner.token, "POST", "/api/feedback/retention", {});
    expect(r.status).toBe(200); expect(r.body.data.dryRun).toBe(true);
    expect((await api.call(owner.token, "POST", "/api/feedback/retention", { dryRun: "no" })).status).toBe(400);
  });
});
