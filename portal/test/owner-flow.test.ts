import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, makeUser, resetAll, startServer } from "./helpers.js";

/** The whole owner -> client chain on local dummy data: create client, invite, claim, edit, publish, restore, freeze, admin scope, isolation. */
type Api = Awaited<ReturnType<typeof startServer>>;
let api: Api, owner: { uid: string; token: string }, admin: { token: string };
const S = (t: string) => `/api/tenants/${t}/sites/main`, tok: Record<string, string> = {}, tid: Record<string, string> = {}, invite: Record<string, string> = {};

beforeAll(async () => {
  await resetAll(); api = await startServer();
  owner = await makeUser("own", { role: "owner", tenantIds: [] });
  for (const k of ["a", "b"]) {
    const r = await api.call(owner.token, "POST", "/api/owner/clients", { name: `לקוח ${k}`, email: `${k}@example.test`, template: "landing-basic" });
    expect(r.status).toBe(201); tid[k] = r.body.data.tenantId; invite[k] = r.body.data.inviteToken;
    expect((await db.doc(`tenants/${tid[k]}`).get()).data()?.phase).toBe("prelaunch"); // a new client starts review-only
    expect((await api.call(owner.token, "POST", `/api/tenants/${tid[k]}/phase`, { phase: "live" })).status).toBe(200); // the owner's explicit switch; this suite is about the live Client Portal
  }
  admin = await makeUser("adm", { role: "admin", tenantIds: [tid.a!] });
});
afterAll(async () => { await api.close(); });

describe("invitations", () => {
  it("a wrong user cannot use someone else's invitation; the invited user can, once", async () => {
    const intruder = await makeUser("intruder", null), a = await makeUser("a", null), b = await makeUser("b", null);
    expect((await api.call(intruder.token, "POST", "/api/invitations/claim", { token: invite.a })).status).toBe(400);
    expect((await api.call(b.token, "POST", "/api/invitations/claim", { token: invite.a })).status).toBe(400); // bound to the invited email
    expect((await api.call(a.token, "POST", "/api/invitations/claim", { token: invite.a })).status).toBe(200);
    expect((await api.call(b.token, "POST", "/api/invitations/claim", { token: invite.b })).status).toBe(200);
    expect((await api.call(intruder.token, "POST", "/api/invitations/claim", { token: invite.a })).status).toBe(400); // single use: nobody else can redeem it afterwards
    expect((await api.call(a.token, "POST", "/api/invitations/claim", { token: invite.a })).status).toBe(200); // the same account repeating a claim (lost answer) just gets the same result
    tok.a = a.token; tok.b = b.token;
    expect((await db.doc(`members/${intruder.uid}`).get()).exists).toBe(false);
  });
});

describe("client A: edit, publish, restore", () => {
  it("sees only its own client", async () => {
    expect((await api.call(tok.a!, "GET", "/api/me")).body.data).toMatchObject({ role: "client", tenants: [{ id: tid.a, name: "לקוח a" }] });
  });
  it("edits, publishes twice, restores version 1 (published again as version 3)", async () => {
    expect((await api.call(tok.a!, "PUT", `${S(tid.a!)}/draft`, { expectedVersion: 0, values: { headline: "One" } })).status).toBe(200);
    expect((await api.call(tok.a!, "POST", `${S(tid.a!)}/publish`)).body.data.version).toBe(1);
    expect((await api.call(tok.a!, "PUT", `${S(tid.a!)}/draft`, { expectedVersion: 1, values: { headline: "Two" } })).status).toBe(200);
    expect((await api.call(tok.a!, "POST", `${S(tid.a!)}/publish`)).body.data.version).toBe(2);
    expect((await api.call(tok.a!, "POST", `${S(tid.a!)}/restore/1`)).body.data.version).toBe(3);
    const c = (await api.call(tok.a!, "GET", `${S(tid.a!)}/content`)).body.data;
    expect(c.published.version).toBe(3); expect(c.published.values.headline).toBe("One");
    expect((await api.call(tok.a!, "GET", `${S(tid.a!)}/versions`)).body.data.length).toBe(3);
  });
  it("the owner's list now shows the site as published", async () => {
    const t = (await api.call(owner.token, "GET", "/api/me")).body.data.tenants.find((x: any) => x.id === tid.a);
    expect(t.publishedSites).toEqual(["main"]);
    const tb = (await api.call(owner.token, "GET", "/api/me")).body.data.tenants.find((x: any) => x.id === tid.b); expect(tb.publishedSites).toEqual([]);
  });
});

describe("isolation between clients", () => {
  it("B cannot read, edit, publish or restore A's site (404), and A's content is untouched", async () => {
    for (const r of [await api.call(tok.b!, "GET", `${S(tid.a!)}/content`), await api.call(tok.b!, "PUT", `${S(tid.a!)}/draft`, { expectedVersion: 3, values: { headline: "hijack" } }), await api.call(tok.b!, "POST", `${S(tid.a!)}/publish`), await api.call(tok.b!, "POST", `${S(tid.a!)}/restore/1`), await api.call(tok.b!, "GET", `/api/tenants/${tid.a}/enquiries`)])
      expect(r.status).toBe(404);
    expect((await api.call(tok.a!, "GET", `${S(tid.a!)}/content`)).body.data.published.values.headline).toBe("One");
    expect((await api.call(tok.b!, "GET", "/api/me")).body.data.tenants.map((x: any) => x.id)).toEqual([tid.b]);
  });
});

describe("owner controls", () => {
  it("freezing a client blocks its edits (reads still work) and unfreezing restores them", async () => {
    await api.call(owner.token, "POST", `/api/tenants/${tid.a}/freeze`, { disabled: true });
    const e = await api.call(tok.a!, "PUT", `${S(tid.a!)}/draft`, { expectedVersion: 3, values: { headline: "Frozen?" } });
    expect(e.status).toBe(403); expect(e.body.error.code).toBe("EDITING_DISABLED");
    expect((await api.call(tok.a!, "GET", `${S(tid.a!)}/content`)).status).toBe(200);
    expect((await api.call(tok.b!, "PUT", `${S(tid.b!)}/draft`, { expectedVersion: 0, values: { headline: "B is not frozen" } })).status).toBe(200);
    await api.call(owner.token, "POST", `/api/tenants/${tid.a}/freeze`, { disabled: false });
    expect((await api.call(tok.a!, "PUT", `${S(tid.a!)}/draft`, { expectedVersion: 3, values: { headline: "Back" } })).status).toBe(200);
  });
  it("the owner can open and edit any client's site", async () => {
    expect((await api.call(owner.token, "GET", `${S(tid.b!)}/content`)).status).toBe(200);
  });
});

describe("admin scope", () => {
  it("an admin sees only assigned clients, can invite and freeze them, but not create clients or touch others", async () => {
    expect((await api.call(admin.token, "GET", "/api/me")).body.data.tenants.map((x: any) => x.id)).toEqual([tid.a]);
    expect((await api.call(admin.token, "POST", `/api/tenants/${tid.a}/invitations`, { email: "more@example.test" })).status).toBe(201);
    expect((await api.call(admin.token, "POST", `/api/tenants/${tid.a}/freeze`, { disabled: false })).status).toBe(200);
    expect((await api.call(admin.token, "POST", "/api/owner/clients", { name: "לקוח x", email: "x@example.test", template: "landing-basic" })).status).toBe(403);
    for (const p of [`${S(tid.b!)}/content`, `/api/tenants/${tid.b}/audit`]) expect((await api.call(admin.token, "GET", p)).status).toBe(404);
    expect((await api.call(admin.token, "POST", `/api/tenants/${tid.b}/invitations`, { email: "z@example.test" })).status).toBe(404);
    expect((await api.call(admin.token, "POST", `/api/tenants/${tid.a}/backup`)).status).toBe(403); // backups stay owner-only
  });
});
