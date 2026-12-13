import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { makeUser, resetAll, seedTenant, startServer } from "./helpers.js";

let api: Awaited<ReturnType<typeof startServer>>;
let client: { token: string }, owner: { token: string };
const S = "/api/tenants/t1/sites/main";
const put = (t: string, expectedVersion: number, values: unknown) => api.call(t, "PUT", `${S}/draft`, { expectedVersion, values });

beforeAll(async () => {
  await resetAll(); await seedTenant("t1");
  client = await makeUser("c1", { role: "client", tenantIds: ["t1"] });
  owner = await makeUser("o1", { role: "owner", tenantIds: [] });
  api = await startServer();
});
afterAll(async () => { await api.close(); });

describe("content validation", () => {
  it("rejects markup, control chars, unknown/protected fields, long text, bad links", async () => {
    expect((await put(client.token, 0, { headline: "<script>alert(1)</script>" })).body.error.code).toBe("FORBIDDEN_CHARACTERS");
    expect((await put(client.token, 0, { headline: "a\u0000b" })).body.error.code).toBe("FORBIDDEN_CHARACTERS");
    expect((await put(client.token, 0, { nope: "x" })).body.error.code).toBe("UNKNOWN_FIELD");
    expect((await put(client.token, 0, { seoTitle: "x" })).body.error.code).toBe("PROTECTED_FIELD");
    expect((await put(client.token, 0, { headline: "x".repeat(61) })).body.error.code).toBe("TOO_LONG");
    expect((await put(client.token, 0, { cta: "javascript:alert(1)" })).body.error.code).toBe("INVALID_LINK");
    expect((await put(client.token, 0, { cta: "not a url" })).body.error.code).toBe("INVALID_LINK");
    expect((await put(client.token, 0, { headline: 5 })).body.error.code).toBe("INVALID_VALUE");
  });
  it("staff may edit protected fields; Hebrew text passes", async () => {
    expect((await put(owner.token, 0, { seoTitle: "כותרת SEO" })).status).toBe(200);
  });
});

describe("drafts, concurrency, publish, restore", () => {
  it("optimistic locking returns 409 on a stale edit", async () => {
    const cur = (await api.call(client.token, "GET", `${S}/content`)).body.data.draft.version;
    expect((await put(client.token, cur, { headline: "גרסה ראשונה", cta: "https://example.test/a" })).status).toBe(200);
    expect((await put(client.token, cur, { headline: "stale" })).status).toBe(409);
  });
  it("publish is immutable-versioned; restore re-publishes old values as a new version", async () => {
    expect((await api.call(client.token, "POST", `${S}/publish`)).body.data.version).toBe(1);
    const v = (await api.call(client.token, "GET", `${S}/content`)).body.data.draft.version;
    await put(client.token, v, { headline: "Second" });
    expect((await api.call(client.token, "POST", `${S}/publish`)).body.data.version).toBe(2);
    const r = await api.call(client.token, "POST", `${S}/restore/1`);
    expect(r.body.data.version).toBe(3);
    const c = (await api.call(client.token, "GET", `${S}/content`)).body.data;
    expect(c.published.values.headline).toBe("גרסה ראשונה"); expect(c.published.restoredFrom).toBe(1);
    expect((await api.call(client.token, "GET", `${S}/versions`)).body.data.map((x: any) => x.version)).toEqual([3, 2, 1]);
    expect((await api.call(client.token, "POST", `${S}/restore/99`)).status).toBe(404);
    expect((await api.call(client.token, "POST", `${S}/restore/abc`)).status).toBe(400);
  });
  it("publish refuses when a required field is missing", async () => {
    await resetAll(); await seedTenant("t1");
    const c = await makeUser("c1", { role: "client", tenantIds: ["t1"] });
    expect((await api.call(c.token, "POST", `${S}/publish`)).body.error.code).toBe("MISSING_REQUIRED");
  });
});
