import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MemoryStore } from "../src/storage.js";
import { registerPublicSite } from "../src/public-site.js";
import { db, makeUser, resetAll, seedTenant, startServer } from "./helpers.js";

let api: Awaited<ReturnType<typeof startServer>>;
let a: { token: string }, b: { token: string };
let idA: string, idB: string;
const store = new MemoryStore();
const SA = "/api/tenants/tA/sites/main", SB = "/api/tenants/tB/sites/main";
const IMG = "11111111-2222-3333-4444-555555555555";
const put = (t: string, S: string, expectedVersion: number, values: unknown) => api.call(t, "PUT", `${S}/draft`, { expectedVersion, values });
const draftVersion = async (t: string, S: string) => (await api.call(t, "GET", `${S}/content`)).body.data.draft.version as number;
const pub = async (id: string, path = "latest.json") => { const r = await fetch(`${api.base}/public/${id}/${path}`); return { status: r.status, headers: r.headers, text: await r.text() }; };

beforeAll(async () => {
  await resetAll(); await seedTenant("tA"); await seedTenant("tB");
  idA = await registerPublicSite("tA", "main"); idB = await registerPublicSite("tB", "main");
  a = await makeUser("ca", { role: "client", tenantIds: ["tA"] }); b = await makeUser("cb", { role: "client", tenantIds: ["tB"] });
  await store.put("clean", `tA/${IMG}.webp`, Buffer.from("RIFFdummyWEBP"), "image/webp");
  await db.doc(`tenants/tA/assets/${IMG}`).set({ status: "clean", width: 10, height: 10 });
  api = await startServer({ store });
});
afterAll(async () => { await api.close(); });

describe("public published-content route", () => {
  it("returns 404 before anything is published", async () => {
    expect((await pub(idA)).status).toBe(404);
  });

  it("a draft never appears; publishing makes text and image public; later drafts stay private", async () => {
    await put(a.token, SA, await draftVersion(a.token, SA), { headline: "כותרת פורסמה", hero: IMG });
    expect((await pub(idA)).status).toBe(404); // draft saved, not published
    expect((await api.call(a.token, "POST", `${SA}/publish`)).body.data.version).toBe(1);

    const r = await pub(idA);
    expect(r.status).toBe(200);
    const d = JSON.parse(r.text);
    expect(d.version).toBe(1); expect(d.values.headline).toBe("כותרת פורסמה");
    expect(d.values.hero.path).toBe(`v1/${IMG}.webp`);
    expect(r.headers.get("cache-control")).toBe("no-cache");
    expect(r.headers.get("access-control-allow-origin")).toBe("*");

    const img = await fetch(`${api.base}/public/${idA}/${d.values.hero.path}`);
    expect(img.status).toBe(200); expect(img.headers.get("content-type")).toBe("image/webp");

    // new draft (not published): public output unchanged, panel still holds the draft
    await put(a.token, SA, await draftVersion(a.token, SA), { headline: "טיוטה בלבד" });
    expect(JSON.parse((await pub(idA)).text).values.headline).toBe("כותרת פורסמה");
    expect((await api.call(a.token, "GET", `${SA}/content`)).body.data.draft.values.headline).toBe("טיוטה בלבד");

    // publish again: text updates, version moves
    expect((await api.call(a.token, "POST", `${SA}/publish`)).body.data.version).toBe(2);
    const d2 = JSON.parse((await pub(idA)).text);
    expect(d2.version).toBe(2); expect(d2.values.headline).toBe("טיוטה בלבד");
  });

  it("is isolated: site B shows only B, A's id never exposes B and vice versa", async () => {
    await put(b.token, SB, await draftVersion(b.token, SB), { headline: "אתר B" });
    await api.call(b.token, "POST", `${SB}/publish`);
    expect(JSON.parse((await pub(idB)).text).values.headline).toBe("אתר B");
    expect(JSON.parse((await pub(idA)).text).values.headline).toBe("טיוטה בלבד");
    // B's id cannot fetch A's image (it is stored under A's tenant)
    expect((await pub(idB, `v1/${IMG}.webp`)).status).toBe(404);
  });

  it("refuses internal ids, unknown ids, traversal, bad paths and non-GET methods", async () => {
    expect((await pub("tA")).status).toBe(404);                       // internal tenant id is not a public id
    expect((await pub("x".repeat(32))).status).toBe(404);             // well-formed but unknown
    expect((await pub(idA, "v1/..%2F..%2Flatest.json")).status).toBe(404);
    expect((await pub(idA, `v0/${IMG}.webp`)).status).toBe(404);
    expect((await pub(idA, "v1/not-a-uuid.webp")).status).toBe(404);
    const post = await fetch(`${api.base}/public/${idA}/latest.json`, { method: "POST" });
    expect(post.status).toBe(405);
    // quarantine/clean zones are never reachable through this route
    expect((await pub(idA, `clean/${IMG}.webp`)).status).toBe(404);
  });
});
