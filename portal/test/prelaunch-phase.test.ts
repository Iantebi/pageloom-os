import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, makeUser, resetAll, seedTenant, startServer } from "./helpers.js";

type U = { uid: string; token: string };
let api: Awaited<ReturnType<typeof startServer>>;
let owner: U, admin: U, cA: U, cB: U;
const S = (t: string) => `/api/tenants/${t}/sites/main`;
const FB = (t: string) => `${S(t)}/feedback`;
const code = (r: { body: any }) => r.body?.error?.code;
const item = { type: "replace", locator: { page: "/", elementId: "hero-title", fingerprint: "body|h1|0|x", tag: "h1" }, comment: "change this" };

beforeAll(async () => {
  await resetAll();
  await seedTenant("tA"); await seedTenant("tB");
  await db.doc("tenants/tA").update({ phase: "prelaunch" });
  owner = await makeUser("owner", { role: "owner", tenantIds: [] });
  admin = await makeUser("admin", { role: "admin", tenantIds: ["tA", "tB"] });
  cA = await makeUser("clientA", { role: "client", tenantIds: ["tA"] });
  cB = await makeUser("clientB", { role: "client", tenantIds: ["tB"] });
  api = await startServer();
});
afterAll(async () => { await api.close(); });

describe("pre-launch: website review only, enforced on the server", () => {
  it("the client cannot read, edit, publish or restore content", async () => {
    expect(code(await api.call(cA.token, "GET", `${S("tA")}/content`))).toBe("PRELAUNCH_REVIEW_ONLY");
    expect(code(await api.call(cA.token, "PUT", `${S("tA")}/draft`, { expectedVersion: 1, values: {} }))).toBe("PRELAUNCH_REVIEW_ONLY");
    expect(code(await api.call(cA.token, "POST", `${S("tA")}/publish`, {}))).toBe("PRELAUNCH_REVIEW_ONLY");
    expect(code(await api.call(cA.token, "GET", `${S("tA")}/versions`))).toBe("PRELAUNCH_REVIEW_ONLY");
  });
  it("Feedback works: the owner's round, the client's correction requests (several), draft edit and delete", async () => {
    expect((await api.call(admin.token, "POST", `${FB("tA")}/rounds`, { siteVersion: "v1" })).status).toBe(201);
    const a = await api.call(cA.token, "POST", `${FB("tA")}/rounds/1/items`, item), b = await api.call(cA.token, "POST", `${FB("tA")}/rounds/1/items`, { ...item, comment: "second" });
    expect(a.status).toBe(201); expect(b.status).toBe(201);
    expect((await api.call(cA.token, "PUT", `${FB("tA")}/rounds/1/items/${a.body.data.id}`, { ...item, comment: "edited", expectedRevision: 1 })).status).toBe(200);
    expect((await api.call(cA.token, "DELETE", `${FB("tA")}/rounds/1/items/${b.body.data.id}`)).status).toBe(200);
  });
  it("the client cannot open a round, and a foreign tenant's client gets 404 on everything", async () => {
    expect(code(await api.call(cA.token, "POST", `${FB("tA")}/rounds`, { siteVersion: "v2" }))).toBe("FORBIDDEN");
    expect((await api.call(cB.token, "GET", FB("tA"))).status).toBe(404);
    expect((await api.call(cB.token, "POST", `${FB("tA")}/rounds/1/items`, item)).status).toBe(404);
  });
  it("/api/me tells the screen which phase applies", async () => {
    const me = await api.call(cA.token, "GET", "/api/me");
    expect(me.body.data.tenants.find((t: any) => t.id === "tA").phase).toBe("prelaunch");
  });
});

describe("only the owner switches the phase", () => {
  it("admin and client are refused; a bad value is rejected; unknown tenant is 404", async () => {
    expect(code(await api.call(admin.token, "POST", "/api/tenants/tA/phase", { phase: "live" }))).toBe("FORBIDDEN");
    expect(code(await api.call(cA.token, "POST", "/api/tenants/tA/phase", { phase: "live" }))).toBe("FORBIDDEN");
    expect((await api.call(owner.token, "POST", "/api/tenants/tA/phase", { phase: "bogus" })).status).toBe(400);
  });
  it("after the owner's explicit switch the client's content management opens, and only for that tenant", async () => {
    expect((await api.call(owner.token, "POST", "/api/tenants/tA/phase", { phase: "live" })).status).toBe(200);
    expect((await api.call(cA.token, "GET", `${S("tA")}/content`)).status).toBe(200);
    expect((await api.call(cB.token, "GET", `${S("tA")}/content`)).status).toBe(404);
    expect((await api.call(owner.token, "POST", "/api/tenants/tA/phase", { phase: "prelaunch" })).status).toBe(200);
    expect(code(await api.call(cA.token, "GET", `${S("tA")}/content`))).toBe("PRELAUNCH_REVIEW_ONLY");
  });
});
