import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MemoryStore, testMarkerScanner } from "../src/storage.js";
import { buildSite } from "../site-builder/build-site.mjs";
import { makeUser, resetAll, seedTenant, startServer } from "./helpers.js";

/**
 * A client's whole journey on the emulators, for TWO dummy clients side by side: sign in, see only their own site, edit text,
 * upload an image, publish, and the public site built from what was published. Each one must only ever see their own.
 * (What this cannot cover - real Identity Platform sign-in, the real scanner, the real hosting - is listed in the pilot document.)
 */
const S = (t: string) => `/api/tenants/${t}/sites/main`;
const png = (c: string) => sharp({ create: { width: 90, height: 60, channels: 3, background: c } }).png().toBuffer();

describe("client journey, two dummy clients", () => {
  let api: Awaited<ReturnType<typeof startServer>>, store: MemoryStore, tmp = "";
  const tok: Record<string, string> = {}, asset: Record<string, string> = {};
  const login = async (email: string) => { // the same sign-in route the SPA uses in the demo mode
    const r = await fetch(`${api.base}/dev/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password: "Dummy-pass-123!" }) });
    expect(r.status).toBe(200); return ((await r.json()) as { idToken: string }).idToken;
  };
  const exportPublished = async (t: string, to: string) => { for (const p of await store.list("published", `${t}/main/`)) { const f = join(to, p.slice(`${t}/main/`.length)); await mkdir(dirname(f), { recursive: true }); await writeFile(f, (await store.get("published", p))!); } };

  beforeAll(async () => {
    await resetAll(); await seedTenant("tA", { name: "Dummy A" }); await seedTenant("tB", { name: "Dummy B" });
    await makeUser("clienta", { role: "client", tenantIds: ["tA"] }); await makeUser("clientb", { role: "client", tenantIds: ["tB"] });
    store = new MemoryStore(); api = await startServer({ store, scanner: testMarkerScanner, devLogin: true });
    tmp = await mkdtemp(join(tmpdir(), "pl-e2e-"));
  });
  afterAll(async () => { await api.close(); await rm(tmp, { recursive: true, force: true }); });

  it("sign-in: wrong password is refused, no token means no access, the right one works and shows only the client's own tenant", async () => {
    expect((await fetch(`${api.base}/dev/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "clienta@example.test", password: "wrong" }) })).status).toBe(401);
    expect((await api.call(null, "GET", `${S("tA")}/content`)).status).toBe(401);
    expect((await fetch(`${api.base}/`)).status).toBe(200); // the sign-in page itself is served
    tok.A = await login("clienta@example.test"); tok.B = await login("clientb@example.test");
    const a = await api.call(tok.A, "GET", "/api/me"), b = await api.call(tok.B, "GET", "/api/me");
    expect(a.status).toBe(200); expect(JSON.stringify(a.body)).toContain("tA"); expect(JSON.stringify(a.body)).not.toContain("tB");
    expect(JSON.stringify(b.body)).toContain("tB"); expect(JSON.stringify(b.body)).not.toContain("tA");
  });

  it.each([["A", "tA", "#2255aa"], ["B", "tB", "#aa5522"]])("client %s edits text, uploads an image and publishes", async (k, t, color) => {
    expect((await api.call(tok[k]!, "GET", `${S(t)}/content`)).body.data).toMatchObject({ draft: { version: 0 }, published: null });
    const draft = await api.call(tok[k]!, "PUT", `${S(t)}/draft`, { expectedVersion: 0, values: { headline: `Headline of ${k}` } }); expect(draft.status).toBe(200);
    expect((await api.call(tok[k]!, "PUT", `${S(t)}/draft`, { expectedVersion: 1, values: { seoTitle: "not for clients" } })).status).toBeGreaterThanOrEqual(400); // staff-only field
    const init = await api.call(tok[k]!, "POST", `${S(t)}/assets`, { size: 1000 }); expect(init.status).toBe(201); asset[k] = init.body.data.assetId;
    expect((await api.raw(tok[k]!, "PUT", `${S(t)}/assets/${asset[k]}/blob`, await png(color))).status).toBeLessThan(300);
    expect((await api.call(tok[k]!, "POST", `${S(t)}/assets/${asset[k]}/finalize`)).body.data.status).toBe("clean");
    expect((await api.call(tok[k]!, "PUT", `${S(t)}/draft`, { expectedVersion: 1, values: { headline: `Headline of ${k}`, hero: asset[k] } })).status).toBe(200);
    const pub = await api.call(tok[k]!, "POST", `${S(t)}/publish`); expect(pub.status).toBe(201); expect(pub.body.data.version).toBe(1);
    const c = (await api.call(tok[k]!, "GET", `${S(t)}/content`)).body.data;
    expect(c.published.version).toBe(1); expect(c.published.values.headline).toBe(`Headline of ${k}`);
    const img = await api.raw(tok[k]!, "GET", `${S(t)}/assets/${asset[k]}/file`, null); expect(img.status).toBe(200); expect(img.contentType).toContain("image/webp");
    expect((await sharp(img.bytes).metadata()).format).toBe("webp");
  });

  it("each client sees ONLY their own: no read, edit, publish, upload or image fetch across tenants, in either direction", async () => {
    for (const [me, other, ot] of [["A", "B", "tB"], ["B", "A", "tA"]] as const) {
      const t = tok[me]!;
      for (const r of [
        await api.call(t, "GET", `${S(ot)}/content`), await api.call(t, "GET", `${S(ot)}/versions`),
        await api.call(t, "PUT", `${S(ot)}/draft`, { expectedVersion: 1, values: { headline: "hijack" } }), await api.call(t, "POST", `${S(ot)}/publish`),
        await api.call(t, "POST", `${S(ot)}/assets`, { size: 10 }), await api.call(t, "GET", `${S(ot)}/assets/${asset[other]}`),
        await api.raw(t, "GET", `${S(ot)}/assets/${asset[other]}/file`, null),
      ]) { expect([403, 404], `${me} -> ${ot}`).toContain(r.status); expect(JSON.stringify((r as { body?: unknown }).body ?? "")).not.toContain(`Headline of ${other}`); }
      // an image of the other tenant cannot be smuggled into my own page either
      const mine = (await api.call(t, "GET", `${S(me === "A" ? "tA" : "tB")}/content`)).body.data.draft.version;
      expect((await api.call(t, "PUT", `${S(me === "A" ? "tA" : "tB")}/draft`, { expectedVersion: mine, values: { hero: asset[other] } })).status).toBeGreaterThanOrEqual(400);
    }
    // nothing of the other client leaked or changed
    expect((await api.call(tok.A!, "GET", `${S("tA")}/content`)).body.data.published.values.headline).toBe("Headline of A");
    expect((await api.call(tok.B!, "GET", `${S("tB")}/content`)).body.data.published.values.headline).toBe("Headline of B");
  });

  it("the public sites built from what was published show each client's own text and image, and nothing of the other", async () => {
    for (const [k, t, o] of [["A", "tA", "B"], ["B", "tB", "A"]] as const) {
      await exportPublished(t, join(tmp, `pub-${k}`)); await buildSite({ inDir: join(tmp, `pub-${k}`), outDir: join(tmp, `site-${k}`) });
      const html = await readFile(join(tmp, `site-${k}`, "index.html"), "utf8");
      expect(html).toContain(`Headline of ${k}`); expect(html).not.toContain(`Headline of ${o}`); expect(html).not.toContain(asset[o]!);
      expect(html).toContain(asset[k]!);
    }
  });
});
