import { readFileSync } from "node:fs";
import { request } from "node:http";
import { runInNewContext } from "node:vm";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MemoryStore, testMarkerScanner } from "../src/storage.js";
import { db, makeUser, resetAll, seedTenant, startServer, reviewSession } from "./helpers.js";

/**
 * Two clients, two tenants, ONE site copy (same registered origin). Each review link belongs to exactly one client/site: the server takes tenant, site,
 * account and origin from the stored session on every request, the hint in the link is only a routing aid, and nothing of the other client is reachable.
 */
const SITE = "https://shared-copy.example.test";
type U = { uid: string; token: string };
let api: Awaited<ReturnType<typeof startServer>>, store: MemoryStore;
let admin: U, cA: U, cB: U, rA: string, rB: string;
const FB = (t: string) => `/api/tenants/${t}/sites/main/feedback`;
const png = (c: string) => sharp({ create: { width: 32, height: 32, channels: 3, background: c } }).png().toBuffer();
const item = (comment: string, attachments: string[] = []) => ({ type: "replace", locator: { page: "/", elementId: "hero", fingerprint: "sec:hero|h1|0|x", tag: "h1" }, comment, attachments });
// fetch() cannot set Origin; node:http sends exactly what the overlay's browser would.
const h = (path: string, method: string, token: string, body?: unknown, raw?: Buffer, origin: string | null = SITE) => new Promise<{ status: number; body: any; buf: Buffer }>((resolve, reject) => {
  const u = new URL(api.base + path), payload = raw ?? (body === undefined ? undefined : Buffer.from(JSON.stringify(body)));
  const req = request({ host: u.hostname, port: u.port, path: u.pathname, method, headers: { authorization: `Bearer ${token}`, ...(origin ? { origin } : {}), ...(body !== undefined ? { "content-type": "application/json" } : raw ? { "content-type": "application/octet-stream" } : {}) } }, res => {
    const chunks: Buffer[] = []; res.on("data", c => chunks.push(c)); res.on("end", () => { const buf = Buffer.concat(chunks); let b: any = null; try { b = JSON.parse(buf.toString()); } catch { /* binary */ } resolve({ status: res.statusCode ?? 0, body: b, buf }); });
  });
  req.on("error", reject); if (payload) req.write(payload); req.end();
});
async function upload(token: string, t: string, bytes: Buffer) {
  const init = await h(`${FB(t)}/attachments`, "POST", token, { size: bytes.length }); const id = init.body?.data?.assetId as string;
  await h(`${FB(t)}/attachments/${id}/blob`, "PUT", token, undefined, bytes);
  const fin = await h(`${FB(t)}/attachments/${id}/finalize`, "POST", token, {}); return { id, init, fin };
}
let aAsset = "", bAsset = "", aItem = "", bItem = "";

beforeAll(async () => {
  await resetAll(); await seedTenant("tA"); await seedTenant("tB");
  for (const t of ["tA", "tB"]) await db.doc(`tenants/${t}/sites/main`).set({ allowedOrigins: [SITE] }, { merge: true });   // the SAME copy for both clients
  admin = await makeUser("admin", { role: "admin", tenantIds: ["tA", "tB"] });
  cA = await makeUser("clientA", { role: "client", tenantIds: ["tA"] }); cB = await makeUser("clientB", { role: "client", tenantIds: ["tB"] });
  store = new MemoryStore(); api = await startServer({ store, scanner: testMarkerScanner });
  for (const t of ["tA", "tB"]) expect((await api.call(admin.token, "POST", `${FB(t)}/rounds`, { siteVersion: "v1" })).status).toBe(201);
  rA = (await reviewSession(api, cA.token, FB("tA"), SITE)).token; rB = (await reviewSession(api, cB.token, FB("tB"), SITE)).token;
  const ua = await upload(rA, "tA", await png("#cc3333")), ub = await upload(rB, "tB", await png("#33cc33"));
  expect(ua.fin.status).toBe(200); expect(ub.fin.status).toBe(200); aAsset = ua.id; bAsset = ub.id;
  const ia = await h(`${FB("tA")}/rounds/1/items`, "POST", rA, item("A request", [aAsset])), ib = await h(`${FB("tB")}/rounds/1/items`, "POST", rB, item("B request", [bAsset]));
  expect(ia.status).toBe(201); expect(ib.status).toBe(201); aItem = ia.body.data.id; bItem = ib.body.data.id;
});
afterAll(async () => { await api.close(); });

describe("two clients on the same site copy", () => {
  it("each link carries only a routing hint for its own client, and the same origin is registered for both", () => {
    expect(rA).toMatch(/^plr_tA\.main\.[A-Za-z0-9_-]{40,}$/); expect(rB).toMatch(/^plr_tB\.main\.[A-Za-z0-9_-]{40,}$/);
  });
  it("each sees only its own requests and its own files", async () => {
    const la = (await h(`${FB("tA")}/rounds/1/items`, "GET", rA)).body.data.items, lb = (await h(`${FB("tB")}/rounds/1/items`, "GET", rB)).body.data.items;
    expect(la.map((i: any) => i.comment)).toEqual(["A request"]); expect(lb.map((i: any) => i.comment)).toEqual(["B request"]);
    expect(la[0].attachments).toEqual([aAsset]); expect(lb[0].attachments).toEqual([bAsset]);
    const fa = await h(`${FB("tA")}/attachments/${aAsset}/file`, "GET", rA), fb = await h(`${FB("tB")}/attachments/${bAsset}/file`, "GET", rB);
    expect(fa.status).toBe(200); expect(fb.status).toBe(200); expect(fa.buf.equals(fb.buf)).toBe(false);
  });
  it("A's link cannot read, write or fetch anything of B: items, rounds, files, uploads (and the reverse)", async () => {
    for (const [tok, own, other, otherAsset, otherItem] of [[rA, "tA", "tB", bAsset, bItem], [rB, "tB", "tA", aAsset, aItem]] as const) {
      expect((await h(FB(other), "GET", tok)).status).toBe(401);
      expect((await h(`${FB(other)}/rounds/1/items`, "GET", tok)).status).toBe(401);
      expect((await h(`${FB(other)}/rounds/1/items`, "POST", tok, item("intrusion"))).status).toBe(401);
      expect((await h(`${FB(other)}/rounds/1/items/${otherItem}`, "PUT", tok, { ...item("x"), expectedRevision: 1 })).status).toBe(401);
      expect((await h(`${FB(other)}/attachments/${otherAsset}/file`, "GET", tok)).status).toBe(401);
      expect((await h(`${FB(other)}/attachments`, "POST", tok, { size: 10 })).status).toBe(401);
      expect((await h(`${FB(other)}/rounds/1/submit`, "POST", tok, {})).status).toBe(401);
      // inside its OWN site it still cannot reference or read the other client's file
      const ref = await h(`${FB(own)}/rounds/1/items`, "POST", tok, item("borrow", [otherAsset])); expect(ref.status).toBe(400); expect(ref.body.error.code).toBe("INVALID_ATTACHMENT");
      expect([401, 404]).toContain((await h(`${FB(own)}/attachments/${otherAsset}/file`, "GET", tok)).status);
    }
    expect((await db.doc(`tenants/tB/feedback/main/rounds/1/items/${bItem}`).get()).data()!.comment).toBe("B request");   // nothing of B changed
  });
  it("a hint that disagrees with the stored session, or a stripped/forged link, is refused", async () => {
    const secretA = rA.split(".")[2]!;
    expect((await h(FB("tB"), "GET", `plr_tB.main.${secretA}`)).status).toBe(401);          // A's secret with B's hint
    expect((await h(FB("tA"), "GET", `plr_tB.main.${secretA}`)).status).toBe(401);
    expect((await h(FB("tA"), "GET", `plr_tA.other.${secretA}`)).status).toBe(401);
    expect((await h(FB("tA"), "GET", `plr_${secretA}`)).status).toBe(401);                    // hint stripped: no such session
    expect((await h(FB("tA"), "GET", rA)).status).toBe(200);                                  // and the real link still works
  });
  it("the account and origin are re-checked on every request", async () => {
    expect((await h(FB("tA"), "GET", rA, undefined, undefined, "https://evil.example.test")).status).toBe(401);
    expect((await h(FB("tA"), "GET", rA, undefined, undefined, null)).status).toBe(401);
    await db.doc(`members/${cB.uid}`).update({ disabled: true });
    expect((await h(FB("tB"), "GET", rB)).status).toBe(401); expect((await h(FB("tA"), "GET", rA)).status).toBe(200);
    await db.doc(`members/${cB.uid}`).update({ disabled: false });
    expect((await h(FB("tB"), "GET", rB)).status).toBe(200);
  });
  it("a token without the client and site in it is refused, even for its own site", async () => {
    const legacy = "plr_" + "L".repeat(43);
    const { createHash } = await import("node:crypto");
    await db.collection("reviewSessions").doc(createHash("sha256").update(legacy).digest("hex")).set({ tenantId: "tA", siteId: "main", uid: cA.uid, origin: SITE, createdAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 600000).toISOString() });
    expect((await h(FB("tA"), "GET", legacy)).status).toBe(401); expect((await h(FB("tB"), "GET", legacy)).status).toBe(401);
  });
});

describe("the loader on the site copy", () => {
  const src = readFileSync(new URL("../public/feedback/loader.js", import.meta.url), "utf8");
  const CODE = `plx_tA.main.${"c".repeat(43)}`, OTHER = `plx_tB.main.${"c".repeat(43)}`;
  const run = async (hash: string, { dataset = { tenant: "tA", site: "main" } as Record<string, string>, stored = null as string | null, answer = null as string | null } = {}) => {
    const added: any[] = [], store: Record<string, string> = stored ? { plr: stored } : {}, asked: any[] = [];
    const doc: any = { currentScript: { src: "https://portal.example.test/feedback/loader.js", dataset }, createElement: (tag: string) => ({ tag, dataset: {}, style: {}, setAttribute() {} }), head: { appendChild: (e: any) => added.push(e) }, body: { appendChild: (e: any) => added.push(e) } };
    const fetch = async (url: string, o: any) => { asked.push({ url, body: o.body }); return { ok: !!answer, json: async () => ({ data: { token: answer } }) }; };
    runInNewContext(src, { document: doc, location: { hash, pathname: "/", search: "" }, history: { replaceState() {} }, sessionStorage: { setItem: (k: string, v: string) => { store[k] = v; }, getItem: (k: string) => store[k] ?? null, removeItem: (k: string) => { delete store[k]; } }, URL, fetch });
    await new Promise(r => setTimeout(r, 10));
    return { overlay: added.find(e => e.src)?.dataset, warning: added.find(e => e.tag === "div"), kept: store.plr, asked };
  };
  it("exchanges the code once and starts with the session it gets back", async () => {
    const r = await run(`#pl-review=${CODE}`, { answer: rA });
    expect(r.asked).toHaveLength(1); expect(r.asked[0].url).toBe("https://portal.example.test/api/tenants/tA/sites/main/feedback/review-exchange");
    expect(r.overlay).toMatchObject({ tenant: "tA", site: "main", api: "https://portal.example.test", token: rA }); expect(r.kept).toBe(rA);
    expect((await run("", { stored: rA })).overlay).toMatchObject({ token: rA }); // same tab, after a reload
    expect((await run("")).overlay).toBeUndefined(); // no link: inert
  });
  it("tells the person when the link is no longer valid", async () => {
    const r = await run(`#pl-review=${CODE}`);
    expect(r.overlay).toBeUndefined(); expect(r.warning?.textContent).toContain("no longer valid");
  });
  it("fails closed on a missing or different identifier: nothing is sent, loaded or kept", async () => {
    for (const [hash, o] of [[`#pl-review=${OTHER}`, {}], [`#pl-review=${CODE}`, { dataset: {} }], [`#pl-review=${CODE}`, { dataset: { tenant: "tA" } }], [`#pl-review=${CODE}`, { dataset: { tenant: "tA", site: "other" } }], ["", { stored: rB }]] as const) {
      const r = await run(hash, { answer: rA, ...o }); expect(r.asked, hash).toHaveLength(0); expect(r.overlay).toBeUndefined(); expect(r.kept).toBeUndefined();
    }
    const swapped = await run(`#pl-review=${CODE}`, { answer: rB }); // a session for another client is not accepted
    expect(swapped.overlay).toBeUndefined();
    expect((await run(`#pl-review=${rA}`, { answer: rA })).overlay).toBeUndefined(); // a session token in a link is ignored
  });
});
