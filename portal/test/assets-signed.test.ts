import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getFirestore } from "firebase-admin/firestore";
import { STALE_UPLOAD_MS } from "../src/assets.js";
import { LIMITS } from "../src/media.js";
import { MemoryStore, testMarkerScanner, type Zone } from "../src/storage.js";
import { type SigningBucket, createUploadSlots } from "../src/upload-url.js";
import { makeUser, resetAll, seedTenant, startServer } from "./helpers.js";

/** Records every object read, so tests can prove oversized objects are NEVER read. */
class SpyStore extends MemoryStore {
  gets: string[] = []; heads: string[] = [];
  override async get(z: Zone, p: string, o?: { maxBytes?: number }) { this.gets.push(`${z}:${p}`); return super.get(z, p, o); }
  override async head(z: Zone, p: string) { this.heads.push(`${z}:${p}`); return super.head(z, p); }
}
const png = () => sharp({ create: { width: 64, height: 48, channels: 3, background: "#2255aa" } }).png().toBuffer();
const S = (t: string) => `/api/tenants/${t}/sites/main`;

describe("asset API in direct-to-bucket (signed URL) mode", () => {
  let api: Awaited<ReturnType<typeof startServer>>, store: SpyStore, cA: { token: string };
  const signed: string[] = [];
  const bucket: SigningBucket = { file: key => ({ getSignedUrl: async () => { signed.push(key); return [`https://signed.example.test/${key}`]; } }) };
  const init = (size: number, tok = cA.token, t = "tA") => api.call(tok, "POST", `${S(t)}/assets`, { size });
  const key = (id: string) => `tA/${id}`;

  beforeAll(async () => {
    await resetAll(); await seedTenant("tA"); await seedTenant("tB");
    cA = await makeUser("a", { role: "client", tenantIds: ["tA"] });
    store = new SpyStore(); api = await startServer({ store, scanner: testMarkerScanner, uploads: createUploadSlots({ bucket }) });
  });
  afterAll(async () => { await api.close(); });

  it("init returns a slot bound to the declared size; the through-the-API upload route does not exist", async () => {
    const bytes = await png(), r = await init(bytes.length);
    expect(r.status).toBe(201);
    const { assetId, upload } = r.body.data;
    expect(upload).toMatchObject({ method: "PUT", url: `https://signed.example.test/tA/${assetId}`, headers: { "content-type": "application/octet-stream", "x-goog-content-length-range": `1,${bytes.length}`, "x-goog-if-generation-match": "0" } });
    expect((await api.raw(cA.token, "PUT", `${S("tA")}/assets/${assetId}/blob`, bytes)).status).toBe(404);
  });
  it("finalize before the upload arrived: 409 UPLOAD_MISSING and the asset stays 'pending' (finalize can be retried)", async () => {
    const bytes = await png(), { assetId } = (await init(bytes.length)).body.data;
    const early = await api.call(cA.token, "POST", `${S("tA")}/assets/${assetId}/finalize`);
    expect(early.status).toBe(409); expect(early.body.error.code).toBe("UPLOAD_MISSING");
    expect((await api.call(cA.token, "GET", `${S("tA")}/assets/${assetId}`)).body.data.status).toBe("pending");
    await store.put("quarantine", key(assetId), bytes, "application/octet-stream"); // the browser's direct PUT, simulated
    const done = await api.call(cA.token, "POST", `${S("tA")}/assets/${assetId}/finalize`);
    expect(done.body.data.status).toBe("clean");
    expect((await api.call(cA.token, "POST", `${S("tA")}/assets/${assetId}/finalize`)).body.error.code).toBe("INVALID_STATE"); // not a second time
    expect((await api.raw(cA.token, "GET", `${S("tA")}/assets/${assetId}/file`, null)).status).toBe(200);
  });
  it("an aged-out reservation cannot be finalized, even when its file did reach quarantine", async () => {
    const bytes = await png(), { assetId } = (await init(bytes.length)).body.data;
    await store.put("quarantine", key(assetId), bytes, "application/octet-stream");
    await getFirestore().doc(`tenants/tA/assets/${assetId}`).update({ createdAt: new Date(Date.now() - STALE_UPLOAD_MS - 1000).toISOString() });
    const late = await api.call(cA.token, "POST", `${S("tA")}/assets/${assetId}/finalize`);
    expect(late.status).toBe(409); expect(late.body.error.code).toBe("INVALID_STATE");
    expect(store.gets.includes(`quarantine:${key(assetId)}`)).toBe(false);
  });
  it("an object bigger than the cap that got into quarantine anyway is rejected from METADATA and never read", async () => {
    const { assetId } = (await init(1000)).body.data;
    await store.put("quarantine", key(assetId), Buffer.alloc(LIMITS.maxBytes + 1024, 1), "application/octet-stream"); // simulates a bypass of the bucket's own size range
    const r = await api.call(cA.token, "POST", `${S("tA")}/assets/${assetId}/finalize`);
    expect(r.body.data).toMatchObject({ status: "rejected", reason: "TOO_LARGE" });
    expect(store.gets.includes(`quarantine:${key(assetId)}`)).toBe(false); // never downloaded
    expect(store.has("quarantine", key(assetId))).toBe(false); // and removed
  });
  it("an object larger than what was DECLARED (even if under the cap) is rejected without being read; smaller than declared is fine", async () => {
    const big = (await init(500)).body.data.assetId as string;
    await store.put("quarantine", key(big), Buffer.alloc(4000, 1), "application/octet-stream");
    expect((await api.call(cA.token, "POST", `${S("tA")}/assets/${big}/finalize`)).body.data).toMatchObject({ status: "rejected", reason: "TOO_LARGE" });
    expect(store.gets.includes(`quarantine:${key(big)}`)).toBe(false);
    const bytes = await png(), small = (await init(5000)).body.data.assetId as string; // declares more than it uploads
    await store.put("quarantine", key(small), bytes, "application/octet-stream");
    expect((await api.call(cA.token, "POST", `${S("tA")}/assets/${small}/finalize`)).body.data.status).toBe("clean");
  });
  it("no URL is ever signed over the cap, and authorization happens BEFORE signing", async () => {
    const before = signed.length;
    const tooBig = await init(LIMITS.maxBytes + 1); expect(tooBig.status).toBe(413);
    const foreign = await init(100, cA.token, "tB"); expect([403, 404]).toContain(foreign.status);
    expect(signed.length).toBe(before); // the signer was not asked for either
    expect((await init(LIMITS.maxBytes)).status).toBe(201); // exactly the cap is allowed
    expect(signed.length).toBe(before + 1);
  });
  it("a different tenant's client cannot finalize or read another tenant's asset", async () => {
    const cB = await makeUser("b", { role: "client", tenantIds: ["tB"] });
    const bytes = await png(), { assetId } = (await init(bytes.length)).body.data;
    await store.put("quarantine", key(assetId), bytes, "application/octet-stream");
    for (const [m, p] of [["POST", `${S("tA")}/assets/${assetId}/finalize`], ["GET", `${S("tA")}/assets/${assetId}`], ["POST", `${S("tB")}/assets/${assetId}/finalize`], ["GET", `${S("tB")}/assets/${assetId}`]] as const)
      expect([403, 404]).toContain((await api.call(cB.token, m, p)).status);
    expect(store.has("quarantine", key(assetId))).toBe(true); // untouched
  });
});
