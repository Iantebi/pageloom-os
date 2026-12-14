import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, makeUser, resetAll, seedTenant, startServer } from "./helpers.js";

type U = { uid: string; token: string };
let api: Awaited<ReturnType<typeof startServer>>;
let owner: U, admin: U, cA: U, cB: U, stranger: U;
const FB = (t: string) => `/api/tenants/${t}/sites/main/feedback`;
const loc = (id = "hero-title") => ({ page: "/", elementId: id, fingerprint: `sec:hero|h1|0|${id}`, tag: "h1", textSnapshot: "Dummy headline" });
const item = (extra: Record<string, unknown> = {}) => ({ type: "replace", locator: loc(), comment: "Please change this", replacementText: "New dummy headline", ...extra });
const code = (r: { body: any }) => r.body?.error?.code;
const openRound = (t = "tA", v = "v-2026-12-12-a") => api.call(admin.token, "POST", `${FB(t)}/rounds`, { siteVersion: v });
const add = async (token: string, t: string, n: number, extra: Record<string, unknown> = {}) => api.call(token, "POST", `${FB(t)}/rounds/${n}/items`, item(extra));

beforeAll(async () => {
  await resetAll();
  for (const t of ["tA", "tB", "tC"]) await seedTenant(t);
  owner = await makeUser("owner", { role: "owner", tenantIds: [] });
  admin = await makeUser("admin", { role: "admin", tenantIds: ["tA", "tB"] });
  cA = await makeUser("clientA", { role: "client", tenantIds: ["tA"] });
  await db.doc("tenants/tA").update({ feedbackApprovers: [cA.uid] }); // the owner has designated this client as approver
  cB = await makeUser("clientB", { role: "client", tenantIds: ["tB"] });
  stranger = await makeUser("stranger", null);
  api = await startServer();
});
afterAll(async () => { await api.close(); });

describe("authorization matrix", () => {
  it("no account, or no membership, gets nothing", async () => {
    expect((await api.call(null, "GET", FB("tA"))).status).toBe(401);
    expect((await api.call(stranger.token, "GET", FB("tA"))).status).toBe(403);
  });
  it("only staff open rounds; the client cannot", async () => {
    expect(code(await api.call(cA.token, "POST", `${FB("tA")}/rounds`, { siteVersion: "v1" }))).toBe("FORBIDDEN");
  });
  it("opening needs an existing site and a version reference", async () => {
    expect((await api.call(admin.token, "POST", `${FB("tA").replace("/sites/main", "/sites/nope")}/rounds`, { siteVersion: "v1" })).status).toBe(404);
    expect((await api.call(admin.token, "POST", `${FB("tA")}/rounds`, {})).status).toBe(400);
    expect((await api.call(admin.token, "POST", `${FB("tA")}/rounds`, { siteVersion: "v1", extra: 1 })).status).toBe(400);
  });
  it("staff cannot author, submit or approve on the client's behalf", async () => {
    expect((await openRound("tA")).status).toBe(201);
    for (const who of [admin, owner]) {
      expect(code(await add(who.token, "tA", 1))).toBe("FORBIDDEN");
      expect(code(await api.call(who.token, "POST", `${FB("tA")}/rounds/1/submit`))).toBe("FORBIDDEN");
      expect(code(await api.call(who.token, "POST", `${FB("tA")}/approval`, { confirm: true, statementVersion: "2" }))).toBe("FORBIDDEN");
    }
  });
  it("the client cannot change statuses or complete a round", async () => {
    expect(code(await api.call(cA.token, "POST", `${FB("tA")}/rounds/1/complete`))).toBe("FORBIDDEN");
    expect(code(await api.call(cA.token, "PUT", `${FB("tA")}/rounds/1/items/${"0".repeat(8)}-0000-0000-0000-${"0".repeat(12)}/status`, { status: "done" }))).toBe("FORBIDDEN");
  });
});

describe("tenant isolation", () => {
  it("client B and a staff member not assigned to tA see 404 on every feedback route of tA", async () => {
    const mk = await add(cA.token, "tA", 1);
    expect(mk.status).toBe(201);
    const id = mk.body.data.id;
    const outsiders: U[] = [cB, (await makeUser("adminB", { role: "admin", tenantIds: ["tB"] }))];
    for (const o of outsiders) {
      const calls = [
        api.call(o.token, "GET", FB("tA")),
        api.call(o.token, "POST", `${FB("tA")}/rounds`, { siteVersion: "x" }),
        api.call(o.token, "GET", `${FB("tA")}/rounds/1/items`),
        add(o.token, "tA", 1),
        api.call(o.token, "PUT", `${FB("tA")}/rounds/1/items/${id}`, { ...item(), expectedRevision: 1 }),
        api.call(o.token, "DELETE", `${FB("tA")}/rounds/1/items/${id}`),
        api.call(o.token, "POST", `${FB("tA")}/rounds/1/submit`),
        api.call(o.token, "PUT", `${FB("tA")}/rounds/1/items/${id}/status`, { status: "done" }),
        api.call(o.token, "POST", `${FB("tA")}/rounds/1/complete`),
        api.call(o.token, "POST", `${FB("tA")}/approval`, { confirm: true, statementVersion: "2" }),
      ];
      for (const r of await Promise.all(calls)) expect([403, 404]).toContain(r.status);
      // the outsiders' own role rules still decide first: a refusal never reveals whether tA has a round
      for (const r of await Promise.all(calls.slice(0, 3))) expect(r.body.data).toBeUndefined();
    }
  });
  it("an item id from tenant A is unusable under tenant B's own round", async () => {
    expect((await openRound("tB")).status).toBe(201);
    const idA = (await api.call(cA.token, "GET", `${FB("tA")}/rounds/1/items`)).body.data.items[0].id;
    const r = await api.call(cB.token, "PUT", `${FB("tB")}/rounds/1/items/${idA}`, { ...item(), expectedRevision: 1 });
    expect(r.status).toBe(404);
    expect((await api.call(cB.token, "GET", `${FB("tB")}/rounds/1/items`)).body.data.items).toHaveLength(0);
  });
});

describe("items", () => {
  it("numbers are sequential, stable and never reused after a delete", async () => {
    const a = (await add(cA.token, "tA", 1, { comment: "second" })).body.data;
    const b = (await add(cA.token, "tA", 1, { comment: "third" })).body.data;
    expect([a.number, b.number]).toEqual([2, 3]);
    expect((await api.call(cA.token, "DELETE", `${FB("tA")}/rounds/1/items/${b.id}`)).status).toBe(200);
    const c = (await add(cA.token, "tA", 1, { comment: "fourth" })).body.data;
    expect(c.number).toBe(4);
    expect(c.siteVersion).toBe("v-2026-12-12-a");
    expect(c.adminStatus).toBe("new");
  });
  it("rejects unknown fields, forged status/ownership fields and empty items", async () => {
    for (const bad of [{ adminStatus: "done" }, { number: 99 }, { createdBy: "x" }, { tenantId: "tB" }, { round: 2 }]) expect((await add(cA.token, "tA", 1, bad)).status).toBe(400);
    expect((await add(cA.token, "tA", 1, { type: "bogus" })).status).toBe(400);
    expect((await add(cA.token, "tA", 1, { comment: "", replacementText: undefined })).status).toBe(400);
    expect((await add(cA.token, "tA", 1, { locator: { ...loc(), page: "javascript:alert(1)" } })).status).toBe(400);
    expect((await add(cA.token, "tA", 1, { attachments: ["not-an-asset-id"] })).status).toBe(400);
    expect((await add(cA.token, "tA", 1, { comment: "x".repeat(2001) })).status).toBe(400);
  });
  it("a remove request needs no text; markup is stored as plain text", async () => {
    expect((await add(cA.token, "tA", 1, { type: "remove", comment: "", replacementText: undefined })).status).toBe(201);
    const r = await add(cA.token, "tA", 1, { comment: "<img src=x onerror=alert(1)>" });
    expect(r.body.data.comment).toBe("<img src=x onerror=alert(1)>"); // stored literally; the UI must render with textContent
  });
  it("autosave is revision-checked: a stale save is refused, a current one bumps the revision", async () => {
    const it0 = (await add(cA.token, "tA", 1, { comment: "draft 1" })).body.data;
    const ok = await api.call(cA.token, "PUT", `${FB("tA")}/rounds/1/items/${it0.id}`, { ...item({ comment: "draft 2" }), expectedRevision: 1 });
    expect(ok.status).toBe(200); expect(ok.body.data.revision).toBe(2); expect(ok.body.data.comment).toBe("draft 2");
    const stale = await api.call(cA.token, "PUT", `${FB("tA")}/rounds/1/items/${it0.id}`, { ...item({ comment: "draft X" }), expectedRevision: 1 });
    expect(stale.status).toBe(409); expect(code(stale)).toBe("REVISION_CONFLICT");
  });
  it("the item cap is enforced", async () => {
    await db.doc("tenants/tB/feedback/main/rounds/1").update({ itemCount: 500 });
    expect(code(await add(cB.token, "tB", 1))).toBe("ITEM_LIMIT");
    await db.doc("tenants/tB/feedback/main/rounds/1").update({ itemCount: 0 });
  });
});

describe("round lock", () => {
  it("submitting an empty round is refused", async () => {
    expect(code(await api.call(cB.token, "POST", `${FB("tB")}/rounds/1/submit`))).toBe("EMPTY_ROUND");
  });
  it("staff cannot work on a round that is still open", async () => {
    const id = (await api.call(cA.token, "GET", `${FB("tA")}/rounds/1/items`)).body.data.items[0].id;
    expect(code(await api.call(admin.token, "PUT", `${FB("tA")}/rounds/1/items/${id}/status`, { status: "done" }))).toBe("ROUND_NOT_SUBMITTED");
    expect(code(await api.call(admin.token, "POST", `${FB("tA")}/rounds/1/complete`))).toBe("ROUND_NOT_SUBMITTED");
  });
  it("a submit racing with writes never lets an item in after the lock", async () => {
    const calls = [api.call(cA.token, "POST", `${FB("tA")}/rounds/1/submit`), ...Array.from({ length: 12 }, (_, i) => add(cA.token, "tA", 1, { comment: `race ${i}` }))];
    const [submit, ...adds] = await Promise.all(calls);
    expect(submit!.status).toBe(201);
    const stored = (await db.collection("tenants/tA/feedback/main/rounds/1/items").get()).size;
    expect(submit!.body.data.itemCount).toBe(stored); // the hash and count the client submitted equal what is stored
    const round = (await db.doc("tenants/tA/feedback/main/rounds/1").get()).data()!;
    expect(round.itemCount).toBe(stored);
    for (const a of adds) expect([201, 409]).toContain(a.status);
    // anything that did not make it before the lock was refused with ROUND_LOCKED, nothing else
    for (const a of adds.filter(x => x.status !== 201)) expect(code(a)).toBe("ROUND_LOCKED");
  });
  it("after submit the client can no longer create, edit, delete or submit again", async () => {
    const id = (await api.call(cA.token, "GET", `${FB("tA")}/rounds/1/items`)).body.data.items[0].id;
    expect(code(await add(cA.token, "tA", 1))).toBe("ROUND_LOCKED");
    expect(code(await api.call(cA.token, "PUT", `${FB("tA")}/rounds/1/items/${id}`, { ...item(), expectedRevision: 1 }))).toBe("ROUND_LOCKED");
    expect(code(await api.call(cA.token, "DELETE", `${FB("tA")}/rounds/1/items/${id}`))).toBe("ROUND_LOCKED");
    expect(code(await api.call(cA.token, "POST", `${FB("tA")}/rounds/1/submit`))).toBe("ROUND_LOCKED");
  });
  it("the submitted round records who, when and an integrity hash", async () => {
    const r = (await db.doc("tenants/tA/feedback/main/rounds/1").get()).data()!;
    expect(r.status).toBe("submitted"); expect(r.submittedBy).toBe(cA.uid); expect(r.itemsHash).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("rounds, completion and approval", () => {
  let ids: string[];
  it("round 2 cannot open before round 1 is completed", async () => {
    expect(code(await openRound("tA", "v-b"))).toBe("PREVIOUS_ROUND_NOT_COMPLETED");
  });
  it("staff work the items; completion needs every item resolved", async () => {
    ids = (await api.call(admin.token, "GET", `${FB("tA")}/rounds/1/items`)).body.data.items.map((i: { id: string }) => i.id);
    expect((await api.call(admin.token, "PUT", `${FB("tA")}/rounds/1/items/${ids[0]}/status`, { status: "done" })).status).toBe(200);
    expect((await db.doc("tenants/tA/feedback/main/rounds/1").get()).data()!.status).toBe("in_progress");
    expect(code(await api.call(admin.token, "POST", `${FB("tA")}/rounds/1/complete`))).toBe("UNRESOLVED_ITEMS");
  });
  it("out-of-scope needs a reason", async () => {
    expect((await api.call(admin.token, "PUT", `${FB("tA")}/rounds/1/items/${ids[1]}/status`, { status: "out_of_scope" })).status).toBe(400);
    expect((await api.call(admin.token, "PUT", `${FB("tA")}/rounds/1/items/${ids[1]}/status`, { status: "out_of_scope", note: "New page, outside the agreed scope" })).status).toBe(200);
  });
  it("approval is refused while a round is not completed", async () => {
    expect(code(await api.call(cA.token, "POST", `${FB("tA")}/approval`, { confirm: true, statementVersion: "2" }))).toBe("ROUNDS_NOT_COMPLETED");
  });
  it("round 1 completes, round 2 opens, and a third round is never allowed", async () => {
    for (const id of ids.slice(2)) expect((await api.call(admin.token, "PUT", `${FB("tA")}/rounds/1/items/${id}/status`, { status: "done" })).status).toBe(200);
    expect((await api.call(admin.token, "POST", `${FB("tA")}/rounds/1/complete`)).status).toBe(201);
    expect((await openRound("tA", "v-b")).status).toBe(201);
    expect((await add(cA.token, "tA", 2, { comment: "round two" })).body.data.number).toBe(1); // numbering restarts per round
    expect((await api.call(cA.token, "POST", `${FB("tA")}/rounds/2/submit`)).status).toBe(201);
    const items2 = (await api.call(admin.token, "GET", `${FB("tA")}/rounds/2/items`)).body.data.items;
    for (const i of items2) await api.call(admin.token, "PUT", `${FB("tA")}/rounds/2/items/${i.id}/status`, { status: "done" });
    expect((await api.call(admin.token, "POST", `${FB("tA")}/rounds/2/complete`)).status).toBe(201);
    expect(code(await openRound("tA", "v-c"))).toBe("MAX_ROUNDS_REACHED");
    expect((await api.call(cA.token, "GET", `${FB("tA")}/rounds/3/items`)).status).toBe(404);
  });
  it("final approval needs the exact statement, is create-only and closes the site to new rounds", async () => {
    expect((await api.call(cA.token, "POST", `${FB("tA")}/approval`, { confirm: true })).status).toBe(400);
    expect((await api.call(cA.token, "POST", `${FB("tA")}/approval`, { confirm: false, statementVersion: "2" })).status).toBe(400);
    const ok = await api.call(cA.token, "POST", `${FB("tA")}/approval`, { confirm: true, statementVersion: "2" });
    expect(ok.status).toBe(201); expect(ok.body.data.digest).toMatch(/^[0-9a-f]{64}$/); expect(ok.body.data.rounds).toBe(2);
    expect(code(await api.call(cA.token, "POST", `${FB("tA")}/approval`, { confirm: true, statementVersion: "2" }))).toBe("ALREADY_APPROVED");
    const rec = (await db.doc("tenants/tA/feedback/main/approval/final").get()).data()!;
    expect(rec.approvedBy).toBe(cA.uid); expect(rec.role).toBe("client"); expect(rec.rounds).toHaveLength(2);
    const view = await api.call(cA.token, "GET", FB("tA"));
    expect(view.body.data.approval.digest).toBe(ok.body.data.digest); expect(view.body.data.roundsOpened).toBe(2);
  });
  it("tenant B was never affected by any of this", async () => {
    const v = (await api.call(cB.token, "GET", FB("tB"))).body.data;
    expect(v.roundsOpened).toBe(1); expect(v.approval).toBeNull(); expect(v.rounds[0].status).toBe("open");
  });
});
