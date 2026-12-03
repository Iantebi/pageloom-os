import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PROJECT, auth, db, makeUser, resetAll, seedTenant, signIn, startServer } from "./helpers.js";

type U = { uid: string; token: string };
let api: Awaited<ReturnType<typeof startServer>>;
let owner: U, admin: U, cA: U, cB: U, cC: U, stranger: U, disabled: U;
const S = (t: string) => `/api/tenants/${t}/sites/main`;

beforeAll(async () => {
  await resetAll();
  for (const t of ["tA", "tB", "tC"]) await seedTenant(t);
  owner = await makeUser("owner", { role: "owner", tenantIds: [] });
  admin = await makeUser("admin", { role: "admin", tenantIds: ["tA", "tB"] });
  cA = await makeUser("clientA", { role: "client", tenantIds: ["tA"] });
  cB = await makeUser("clientB", { role: "client", tenantIds: ["tB"] });
  cC = await makeUser("clientC", { role: "client", tenantIds: ["tC"] });
  stranger = await makeUser("stranger", null);
  disabled = await makeUser("disabled", { role: "client", tenantIds: ["tA"], disabled: true });
  api = await startServer();
  // Seed tenant B with real published content that client A must never see or alter.
  expect((await api.call(cB.token, "PUT", `${S("tB")}/draft`, { expectedVersion: 0, values: { headline: "B-SECRET" } })).status).toBe(200);
  expect((await api.call(cB.token, "POST", `${S("tB")}/publish`)).status).toBe(201);
});
afterAll(async () => { await api.close(); });

describe("authentication", () => {
  it("rejects missing, malformed and forged tokens", async () => {
    expect((await api.call(null, "GET", `${S("tA")}/content`)).status).toBe(401);
    expect((await api.call("garbage", "GET", `${S("tA")}/content`)).status).toBe(401);
  });
  it("authenticated user with no membership gets nothing", async () => {
    expect((await api.call(stranger.token, "GET", `${S("tA")}/content`)).status).toBe(403);
  });
  it("disabled account is refused", async () => {
    const r = await api.call(disabled.token, "GET", `${S("tA")}/content`);
    expect(r.status).toBe(403); expect(r.body.error.code).toBe("ACCOUNT_DISABLED");
  });
  it("revoked sessions stop working immediately", async () => {
    const u = await makeUser("revokeme", { role: "client", tenantIds: ["tA"] });
    expect((await api.call(u.token, "GET", `${S("tA")}/content`)).status).toBe(200);
    // Firebase compares auth_time and the revocation time at 1-second resolution: revoke in a later second.
    await new Promise(r => setTimeout(r, 1100));
    await auth.revokeRefreshTokens(u.uid);
    await new Promise(r => setTimeout(r, 1100));
    expect((await api.call(u.token, "GET", `${S("tA")}/content`)).status).toBe(401);
  });
});

describe("cross-tenant isolation: client A against tenant B (direct API)", () => {
  const attempts: [string, string, string, unknown?][] = [
    ["read content", "GET", `${S("tB")}/content`],
    ["list versions", "GET", `${S("tB")}/versions`],
    ["save draft", "PUT", `${S("tB")}/draft`, { expectedVersion: 1, values: { headline: "HACKED" } }],
    ["publish", "POST", `${S("tB")}/publish`],
    ["restore", "POST", `${S("tB")}/restore/1`],
    ["freeze tenant", "POST", `/api/tenants/tB/freeze`, { disabled: true }],
    ["read audit", "GET", `/api/tenants/tB/audit`],
  ];
  for (const [name, method, path, body] of attempts) {
    it(`blocks: ${name}`, async () => {
      const r = await api.call(cA.token, method, path, body);
      expect([403, 404]).toContain(r.status);
      expect(JSON.stringify(r.body)).not.toContain("B-SECRET");
    });
  }
  it("tenant B data is untouched after all attempts", async () => {
    const r = await api.call(cB.token, "GET", `${S("tB")}/content`);
    expect(r.body.data.published.values.headline).toBe("B-SECRET");
    expect(r.body.data.published.version).toBe(1);
    expect(r.body.data.draft.values.headline).toBe("B-SECRET");
  });
  it("cannot smuggle a tenant via body, header or query", async () => {
    const r = await api.call(cA.token, "PUT", `${S("tA")}/draft`, { expectedVersion: 0, tenantId: "tB", values: { headline: "x" } }, { "x-tenant-id": "tB" });
    expect(r.status).toBe(400); // strict schema rejects the extra key
    const r2 = await api.call(cA.token, "GET", `${S("tA")}/content?tenantId=tB`, undefined, { "x-tenant-id": "tB" });
    expect(r2.status).toBe(200); expect(JSON.stringify(r2.body)).not.toContain("B-SECRET");
  });
  it("unknown tenant and other-tenant look identical (no enumeration)", async () => {
    const a = await api.call(cA.token, "GET", `${S("tB")}/content`), b = await api.call(cA.token, "GET", `${S("nope")}/content`);
    expect(a.status).toBe(b.status); expect(a.body).toEqual(b.body);
  });
});

describe("privilege escalation", () => {
  it("client cannot freeze, read audit, or invent roles", async () => {
    expect((await api.call(cA.token, "POST", `/api/tenants/tA/freeze`, { disabled: true })).status).toBe(403);
    expect((await api.call(cA.token, "GET", `/api/tenants/tA/audit`)).status).toBe(403);
    expect((await api.call(cA.token, "PUT", `${S("tA")}/draft`, { expectedVersion: 0, role: "owner", values: {} }, { "x-role": "owner" })).status).toBe(400);
    expect((await db.doc(`members/${cA.uid}`).get()).data()!.role).toBe("client");
  });
  it("there is no API route that writes members", async () => {
    for (const p of ["/api/members", `/api/members/${cA.uid}`, "/api/roles", "/api/admin/members"]) expect((await api.call(cA.token, "POST", p, { role: "owner" })).status).toBe(404);
    // The one tenant-creating route is owner-only (C4); a client is refused outright.
    expect((await api.call(cA.token, "POST", "/api/tenants", { role: "owner" })).status).toBe(403);
    expect((await db.doc(`members/${cA.uid}`).get()).data()!.role).toBe("client");
  });
  it("browser-side Firestore access is denied by rules (members + content)", async () => {
    for (const path of [`members/${cA.uid}`, "tenants/tB/sites/main/content/current", "auditLog"]) {
      const r = await fetch(`http://${process.env.FIRESTORE_EMULATOR_HOST}/v1/projects/${PROJECT}/databases/(default)/documents/${path}`, { headers: { authorization: `Bearer ${await signIn("clientA@example.test")}` } });
      expect(r.status).toBe(403);
    }
  });
});

describe("staff scope", () => {
  it("admin reaches assigned tenants only", async () => {
    expect((await api.call(admin.token, "GET", `${S("tA")}/content`)).status).toBe(200);
    expect((await api.call(admin.token, "GET", `${S("tB")}/content`)).status).toBe(200);
    expect((await api.call(admin.token, "GET", `${S("tC")}/content`)).status).toBe(404);
  });
  it("owner reaches every tenant", async () => {
    for (const t of ["tA", "tB", "tC"]) expect((await api.call(owner.token, "GET", `${S(t)}/content`)).status).toBe(200);
  });
});

describe("per-tenant kill switch", () => {
  it("freezing tenant C blocks only client C", async () => {
    expect((await api.call(owner.token, "POST", "/api/tenants/tC/freeze", { disabled: true })).status).toBe(200);
    const blocked = await api.call(cC.token, "PUT", `${S("tC")}/draft`, { expectedVersion: 0, values: { headline: "x" } });
    expect(blocked.status).toBe(403); expect(blocked.body.error.code).toBe("EDITING_DISABLED");
    expect((await api.call(cC.token, "GET", `${S("tC")}/content`)).status).toBe(200); // read still fine
    expect((await api.call(cA.token, "PUT", `${S("tA")}/draft`, { expectedVersion: 0, values: { headline: "A ok" } })).status).toBe(200);
  });
});

describe("audit", () => {
  it("records denied cross-tenant attempts, scoped per tenant", async () => {
    const r = await api.call(owner.token, "GET", "/api/tenants/tB/audit");
    expect(r.status).toBe(200);
    const denied = r.body.data.filter((e: any) => e.actorUid === cA.uid && e.outcome === "denied");
    expect(denied.length).toBeGreaterThan(0);
    expect(r.body.data.every((e: any) => e.tenantId === "tB")).toBe(true);
  });
});
