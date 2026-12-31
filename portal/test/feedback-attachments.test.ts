import { getFirestore } from "firebase-admin/firestore";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { STALE_UPLOAD_MS } from "../src/assets.js";
import { MemoryStore, TEST_MALWARE_MARKER, testMarkerScanner } from "../src/storage.js";
import { makeUser, resetAll, seedTenant, startServer } from "./helpers.js";

type U = { uid: string; token: string };
let api: Awaited<ReturnType<typeof startServer>>, store: MemoryStore;
let admin: U, cA: U, cB: U;
const FB = (t: string) => `/api/tenants/${t}/sites/main/feedback`;
const AT = (t: string) => `${FB(t)}/attachments`;
const code = (r: { body: any }) => r.body?.error?.code;
const png = () => sharp({ create: { width: 64, height: 48, channels: 3, background: "#3366cc" } }).png().toBuffer();
const item = (attachments: string[] = []) => ({ type: "add", locator: { page: "/", elementId: "hero", fingerprint: "sec:hero|h1|0|x", tag: "h1" }, comment: "Use this picture", attachments });

/** upload -> blob -> finalize, as the browser does; returns the asset id and the finalize result. */
async function upload(tok: string, t: string, bytes: Buffer) {
  const init = await api.call(tok, "POST", AT(t), { size: bytes.length });
  if (init.status !== 201) return { init } as any;
  const id = init.body.data.assetId;
  await api.raw(tok, "PUT", `${AT(t)}/${id}/blob`, bytes);
  const fin = await api.call(tok, "POST", `${AT(t)}/${id}/finalize`);
  return { id, init, fin };
}

beforeAll(async () => {
  await resetAll();
  await seedTenant("tA"); await seedTenant("tB");
  admin = await makeUser("admin", { role: "admin", tenantIds: ["tA", "tB"] });
  cA = await makeUser("clientA", { role: "client", tenantIds: ["tA"] });
  cB = await makeUser("clientB", { role: "client", tenantIds: ["tB"] });
  store = new MemoryStore(); api = await startServer({ store, scanner: testMarkerScanner });
  expect((await api.call(admin.token, "POST", `${FB("tA")}/rounds`, { siteVersion: "v1" })).status).toBe(201);
  expect((await api.call(admin.token, "POST", `${FB("tB")}/rounds`, { siteVersion: "v1" })).status).toBe(201);
});
afterAll(async () => { await api.close(); });

describe("feedback attachments", () => {
  let good: string;
  it("a client uploads an image through the existing pipeline: clean, re-encoded, served with safe headers", async () => {
    const r = await upload(cA.token, "tA", await png());
    expect(r.fin.body.data.status).toBe("clean"); good = r.id;
    const f = await api.raw(cA.token, "GET", `${AT("tA")}/${good}/file`, null);
    expect(f.status).toBe(200);
    expect(String(f.headers.get("content-type"))).toContain("image/webp");
    expect(String(f.headers.get("content-security-policy"))).toContain("sandbox");
  });
  it("staff can view the file but cannot upload attachments on the client's behalf", async () => {
    expect((await api.raw(admin.token, "GET", `${AT("tA")}/${good}/file`, null)).status).toBe(200);
    expect(code(await api.call(admin.token, "POST", AT("tA"), { size: 100 }))).toBe("FORBIDDEN");
  });
  it("non-images are refused: SVG, HTML and malware never reach the clean zone", async () => {
    for (const bytes of [Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>'), Buffer.from("<html></html>")]) {
      expect((await upload(cA.token, "tA", bytes)).fin.body.data.reason).toBe("UNSUPPORTED_TYPE");
    }
    const bad = await upload(cA.token, "tA", Buffer.concat([await png(), Buffer.from(TEST_MALWARE_MARKER)]));
    expect(bad.fin.body.data.status).toBe("rejected");
    expect((await api.raw(cA.token, "GET", `${AT("tA")}/${bad.id}/file`, null)).status).toBe(404);
  });
  it("another client sees 404 for the file, status and delete; they cannot attach it to their own items either", async () => {
    expect((await api.raw(cB.token, "GET", `${AT("tA")}/${good}/file`, null)).status).toBe(404);
    expect((await api.raw(cB.token, "GET", `${AT("tB")}/${good}/file`, null)).status).toBe(404); // own tenant path, foreign id
    expect(code(await api.call(cB.token, "GET", `${AT("tA")}/${good}`))).toBe("NOT_FOUND");
    expect((await api.call(cB.token, "DELETE", `${AT("tA")}/${good}`)).status).toBe(404);
    expect(code(await api.call(cB.token, "POST", `${FB("tB")}/rounds/1/items`, item([good])))).toBe("INVALID_ATTACHMENT");
  });
  it("an item can only reference clean feedback attachments of its own site, listed once", async () => {
    const pending = (await api.call(cA.token, "POST", AT("tA"), { size: 10 })).body.data.assetId; // never finalized
    for (const bad of [[pending], ["0".repeat(8) + "-0000-0000-0000-" + "0".repeat(12)], [good, good]]) {
      expect(code(await api.call(cA.token, "POST", `${FB("tA")}/rounds/1/items`, item(bad)))).toBe("INVALID_ATTACHMENT");
    }
  });
  it("the content library and the feedback attachments are separate worlds", async () => {
    // a client has no content permission at all, but even a staff member's content asset id is unknown to the feedback routes
    const owner = await makeUser("owner", { role: "owner", tenantIds: [] });
    const bytes = await png();
    const c = await api.call(owner.token, "POST", `/api/tenants/tA/sites/main/assets`, { size: bytes.length });
    const cid = c.body.data.assetId;
    await api.raw(owner.token, "PUT", `/api/tenants/tA/sites/main/assets/${cid}/blob`, bytes);
    await api.call(owner.token, "POST", `/api/tenants/tA/sites/main/assets/${cid}/finalize`);
    expect(code(await api.call(cA.token, "GET", `${AT("tA")}/${cid}`))).toBe("NOT_FOUND");
    expect(code(await api.call(cA.token, "POST", `${FB("tA")}/rounds/1/items`, item([cid])))).toBe("INVALID_ATTACHMENT");
    expect(code(await api.call(owner.token, "GET", `/api/tenants/tA/sites/main/assets/${good}`))).toBe("NOT_FOUND"); // and the other way round
  });
  it("attach, update, delete protection, then the round lock freezes it", async () => {
    const mk = await api.call(cA.token, "POST", `${FB("tA")}/rounds/1/items`, item([good]));
    expect(mk.status).toBe(201); expect(mk.body.data.attachments).toEqual([good]);
    const id = mk.body.data.id;
    expect(code(await api.call(cA.token, "DELETE", `${AT("tA")}/${good}`))).toBe("ASSET_IN_USE");
    const up = await api.call(cA.token, "PUT", `${FB("tA")}/rounds/1/items/${id}`, { ...item([]), expectedRevision: 1 });
    expect(up.status).toBe(200); expect(up.body.data.attachments).toEqual([]);
    expect((await api.call(cA.token, "DELETE", `${AT("tA")}/${good}`)).status).toBe(200); // unreferenced now: soft delete
    expect((await api.raw(cA.token, "GET", `${AT("tA")}/${good}/file`, null)).status).toBe(404);
    expect(code(await api.call(cA.token, "PUT", `${FB("tA")}/rounds/1/items/${id}`, { ...item([good]), expectedRevision: 2 }))).toBe("INVALID_ATTACHMENT"); // deleted
  });
  it("a submitted item's attachment can never be deleted (the round is locked)", async () => {
    const r = await upload(cA.token, "tA", await png());
    expect((await api.call(cA.token, "POST", `${FB("tA")}/rounds/1/items`, item([r.id]))).status).toBe(201);
    expect((await api.call(cA.token, "POST", `${FB("tA")}/rounds/1/submit`)).status).toBe(201);
    expect(code(await api.call(cA.token, "DELETE", `${AT("tA")}/${r.id}`))).toBe("ASSET_IN_USE");
    expect((await api.raw(admin.token, "GET", `${AT("tA")}/${r.id}/file`, null)).status).toBe(200); // staff review it
  });
  it("abandoned uploads stop holding open slots, so a bad connection cannot lock a client out", async () => {
    await seedTenant("tS");
    const c = await makeUser("s", { role: "client", tenantIds: ["tS"] });
    const ids: string[] = [];
    for (let i = 0; i < 10; i++) ids.push((await api.call(c.token, "POST", AT("tS"), { size: 10 })).body.data.assetId);
    expect(code(await api.call(c.token, "POST", AT("tS"), { size: 10 }))).toBe("TOO_MANY_OPEN_UPLOADS");
    const old = new Date(Date.now() - STALE_UPLOAD_MS - 1000).toISOString();
    for (const id of ids) await getFirestore().doc(`tenants/tS/assets/${id}`).update({ createdAt: old });
    expect(code(await api.call(c.token, "POST", `${AT("tS")}/${ids[0]}/finalize`))).toBe("INVALID_STATE"); // an aged-out reservation is dead
    expect((await api.raw(c.token, "PUT", `${AT("tS")}/${ids[0]}/blob`, await png())).status).toBe(409); // and takes no bytes
    expect((await api.call(c.token, "POST", AT("tS"), { size: 10 })).status).toBe(201);
  });
  it("feedback uploads have their own quota and never use up the content quota", async () => {
    const { FEEDBACK_QUOTA } = await import("../src/assets.js");
    expect(FEEDBACK_QUOTA.maxAssets).toBeGreaterThan(0);
    for (let i = 0; i < 10; i++) expect((await api.call(cB.token, "POST", AT("tB"), { size: 10 })).status).toBe(201);
    expect(code(await api.call(cB.token, "POST", AT("tB"), { size: 10 }))).toBe("TOO_MANY_OPEN_UPLOADS");
    expect((await api.call(admin.token, "POST", `/api/tenants/tB/sites/main/assets`, { size: 10 })).status).toBe(201); // content side unaffected
  });
});
