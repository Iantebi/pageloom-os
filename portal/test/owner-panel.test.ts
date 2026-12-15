import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auth, db, makeUser, resetAll, seedTenant, startServer } from "./helpers.js";
// @ts-expect-error plain browser module without types
import { clientState, inviteLink } from "../public/owner-state.js";

/** Owner panel: client list data (/api/me), "new client" (/api/owner/clients), empty state and permissions, on the emulators. */
type Api = Awaited<ReturnType<typeof startServer>>;
let api: Api, strict: Api, owner: { uid: string; token: string }, admin: { token: string }, clientA: { token: string }, clientB: { token: string };
const body = { name: "לקוח בדיקה", email: "Invitee@Example.test", template: "landing-basic" };

beforeAll(async () => {
  await resetAll();
  owner = await makeUser("own", { role: "owner", tenantIds: [] });
  api = await startServer(); strict = await startServer({ mfaMode: "staff" });
});
afterAll(async () => { await api.close(); await strict.close(); });

describe("empty state", () => {
  it("an owner with no clients gets a valid /api/me with an empty list (the panel shows the empty screen, not an error)", async () => {
    const r = await api.call(owner.token, "GET", "/api/me");
    expect(r.status).toBe(200); expect(r.body.data).toMatchObject({ role: "owner", tenants: [] });
  });
});

describe("new client", () => {
  let created: any;
  it("owner creates an active tenant with an invitation token, nothing is emailed and the link base is not in the response", async () => {
    const r = await api.call(owner.token, "POST", "/api/owner/clients", body);
    expect(r.status).toBe(201); created = r.body.data;
    expect(created.inviteToken).toMatch(/^[A-Za-z0-9_-]{40,}$/); expect(Object.keys(created).sort()).toEqual(["inviteExpiresAt", "inviteToken", "reused", "tenantId"]);
    expect((await db.doc(`tenants/${created.tenantId}`).get()).data()).toMatchObject({ status: "active", name: "לקוח בדיקה" });
    expect((await db.collection("auditLog").where("action", "==", "tenant.create").get()).size).toBeGreaterThan(0);
  });
  it("the raw token is stored nowhere (only its hash)", async () => {
    expect(JSON.stringify((await db.collection("invitations").get()).docs.map(d => [d.id, d.data()]))).not.toContain(created.inviteToken);
  });
  it("the list shows the client with status, sites, editing state and published state (never content)", async () => {
    const t = (await api.call(owner.token, "GET", "/api/me")).body.data.tenants.find((x: any) => x.id === created.tenantId);
    expect(t).toMatchObject({ name: "לקוח בדיקה", status: "active", editingDisabled: false, sites: ["main"], publishedSites: [] });
    expect(clientState(t)).toEqual({ active: true, frozen: false, sites: 1, published: 0 });
  });
  it("freeze toggles the editing state, and the list reflects it", async () => {
    expect((await api.call(owner.token, "POST", `/api/tenants/${created.tenantId}/freeze`, { disabled: true })).status).toBe(200);
    expect((await api.call(owner.token, "GET", "/api/me")).body.data.tenants[0].editingDisabled).toBe(true);
    await api.call(owner.token, "POST", `/api/tenants/${created.tenantId}/freeze`, { disabled: false });
  });
  it("a second invitation for the existing client works from the list", async () => {
    const r = await api.call(owner.token, "POST", `/api/tenants/${created.tenantId}/invitations`, { email: "second@example.test" });
    expect(r.status).toBe(201); expect(r.body.data.token).toMatch(/^[A-Za-z0-9_-]{40,}$/);
  });
  it("rejects bad input: unknown template, markup in the name, extra fields, bad email, bad site address", async () => {
    for (const bad of [{ ...body, template: "../../etc/passwd" }, { ...body, name: "<b>x</b>" }, { ...body, extra: 1 }, { ...body, email: "nope" }, { ...body, siteUrl: "javascript:alert(1)" }, { ...body, name: "x" }])
      expect((await api.call(owner.token, "POST", "/api/owner/clients", bad)).status, JSON.stringify(bad)).toBeGreaterThanOrEqual(400);
  });
});

describe("permissions and isolation", () => {
  beforeAll(async () => {
    await seedTenant("tA", { status: "active" }); await seedTenant("tB", { status: "active" });
    admin = await makeUser("adm", { role: "admin", tenantIds: ["tA"] }); clientA = await makeUser("ca", { role: "client", tenantIds: ["tA"] }); clientB = await makeUser("cb", { role: "client", tenantIds: ["tB"] });
  });
  it("admin, client and anonymous cannot create clients", async () => {
    for (const tok of [admin.token, clientA.token]) expect((await api.call(tok, "POST", "/api/owner/clients", body)).status).toBe(403);
    expect((await api.call(null, "POST", "/api/owner/clients", body)).status).toBe(401);
  });
  it("owner without a second factor is refused (MFA_REQUIRED) and nothing is created", async () => {
    const before = (await db.collection("tenants").get()).size;
    const r = await strict.call(owner.token, "POST", "/api/owner/clients", { ...body, email: "mfa@example.test" });
    expect(r.status).toBe(403); expect(r.body.error.code).toBe("MFA_REQUIRED");
    expect((await db.collection("tenants").get()).size).toBe(before);
  });
  it("clients and admins only ever see their own tenants in /api/me (no other client leaks into the list)", async () => {
    const ids = async (t: string) => (await api.call(t, "GET", "/api/me")).body.data.tenants.map((x: any) => x.id);
    expect(await ids(clientA.token)).toEqual(["tA"]); expect(await ids(clientB.token)).toEqual(["tB"]); expect(await ids(admin.token)).toEqual(["tA"]);
    expect((await ids(owner.token)).length).toBeGreaterThanOrEqual(3);
  });
  it("an admin or client cannot freeze or invite", async () => {
    expect((await api.call(clientA.token, "POST", "/api/tenants/tA/freeze", { disabled: true })).status).toBe(403);
    expect((await api.call(clientA.token, "POST", "/api/tenants/tA/invitations", { email: "x@example.test" })).status).toBe(403);
    expect((await api.call(clientB.token, "POST", "/api/tenants/tA/freeze", { disabled: true })).status).toBe(403);
  });
  it("creating a client does not change any membership or role", async () => {
    const users = (await auth.listUsers()).users.length, members = (await db.collection("members").get()).size;
    expect((await api.call(owner.token, "POST", "/api/owner/clients", { ...body, name: "עוד לקוח", email: "more@example.test" })).status).toBe(201);
    expect((await db.doc(`members/${owner.uid}`).get()).data()).toEqual({ role: "owner", tenantIds: [] });
    expect((await auth.listUsers()).users.length).toBe(users); expect((await db.collection("members").get()).size).toBe(members); // no account or membership is created by the panel
  });
});

describe("production image", () => {
  it("ships the site templates that /api/owner/clients reads at run time (else new client would fail in the container)", () => {
    expect(readFileSync(new URL("../deploy/Dockerfile.api", import.meta.url), "utf8")).toMatch(/^COPY templates \.\/templates\s*$/m);
    expect(readFileSync(new URL("../.dockerignore", import.meta.url), "utf8")).not.toMatch(/^\/?templates/m);
  });
});

describe("panel code", () => {
  const i18n_js = readFileSync(new URL("../public/i18n.js", import.meta.url), "utf8"), owner_js = readFileSync(new URL("../public/owner.js", import.meta.url), "utf8"), app_js = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
  it("builds the invitation link from the page's own origin and encodes the token", () => { expect(inviteLink("https://portal.pageloom.co.il", "a_b-c")).toBe("https://portal.pageloom.co.il/?invite=a_b-c"); });
  it("clientState copes with missing optional fields", () => { expect(clientState({ status: "provisioning", sites: [] })).toEqual({ active: false, frozen: false, sites: 0, published: 0 }); });
  it("never renders HTML strings or stores the link", () => {
    expect(owner_js).not.toMatch(/innerHTML|insertAdjacentHTML|outerHTML|document\.write|localStorage|sessionStorage/);
    expect(app_js).toContain('import { renderOwnerHome } from "/owner.js"');
  });
  it("a one-time invitation link is dropped on sign-out and on sign-in", () => {
    expect(app_js).toMatch(/await A\.logout\(\); me = null; current = null; ownerNotice = null/); expect(app_js).toMatch(/async function enterApp\(\) \{\r?\n  let claimErr = null; ownerNotice = null/);
  });
  it("the client list has a search that only filters items already on the page (from 4 clients, no request, no HTML strings)", () => {
    expect(owner_js).toContain("me.tenants.length >= 4");
    expect(owner_js).toMatch(/li\.hidden = !hit/); expect(owner_js).toContain('type: "search"');
    expect(owner_js.slice(owner_js.indexOf("ownSearch\", class"), owner_js.indexOf("const list ="))).not.toMatch(/api\(/);
  });
  it("owner help button: staff on the client list get their own help card, not the site tour", () => {
    expect(app_js).toContain("ownerHelp = !ownerHelp"); expect(owner_js).toContain("ownHelpTitle");
    for (const k of ["ownHelpTitle", "ownHelp1", "ownHelp2", "ownHelp3", "ownHelp4", "ownHelp5"]) expect((i18n_js.match(new RegExp(k + ":", "g")) ?? []).length).toBe(2);
  });
  it("the one-time link is kept as data and redrawn on every render, so a language switch translates it", () => {
    expect(app_js).toContain("notice: ownerNotice"); expect(owner_js).toContain("notice ? [linkBox(notice.token, notice.expiresAt)] : []");
    expect(app_js).not.toContain("ownerNotice = hold"); // no DOM node is stored, only data
  });
  it("the owner starts on the client list (also with zero clients) and never links to another app", () => {
    expect(app_js).toMatch(/isStaff\(\) && !current\) \{ renderOwner\(\)/); expect(app_js).toContain("const isStaff = () => me.role === \"owner\" || me.role === \"admin\""); expect(owner_js).toContain("me.role === \"owner\" ? [form] : []");
    expect(owner_js + app_js).not.toMatch(/base44|backend-master|master panel/i);
  });
  it("re-rendering the enquiries card replaces it (no nested card, no duplicate id enq)", () => {
    expect(app_js).toContain('$("enq")?.replaceWith(enquiriesCard())'); expect(app_js).not.toContain('$("enq")?.replaceChildren(');
  });
  it("an unhandled enquiry does not print the text \"null\" (no append of null)", () => {
    expect(app_js).not.toContain("handled ? h(\"span\", { class: \"help\" }, t(\"enqHandled\")) : null, toggle");
    expect(app_js).toContain("box.append(...(handled ? [");
  });
});
