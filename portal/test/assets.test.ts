import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MemoryStore, TEST_MALWARE_MARKER, failClosedScanner, testMarkerScanner } from "../src/storage.js";
import { LIMITS, processImage } from "../src/media.js";
import { makeUser, resetAll, seedTenant, startServer } from "./helpers.js";

const png = (w = 64, h = 48) => sharp({ create: { width: w, height: h, channels: 3, background: "#3366cc" } }).png().toBuffer();
const jpgWithExif = () => sharp({ create: { width: 200, height: 100, channels: 3, background: "#aa3333" } }).withExif({ IFD0: { Copyright: "SECRET-OWNER-NAME", ImageDescription: "gps-and-private-data" } }).jpeg().toBuffer();
const S = (t: string) => `/api/tenants/${t}/sites/main`;

describe("media pipeline (pure)", () => {
  it("accepts JPEG/PNG/WebP, outputs WebP with ALL metadata stripped", async () => {
    const src = await jpgWithExif();
    expect((await sharp(src).metadata()).exif).toBeTruthy(); // sanity: input really carries EXIF
    const r = await processImage(src, testMarkerScanner);
    expect(r.ok).toBe(true);
    if (r.ok) {
      const m = await sharp(r.out).metadata();
      expect(m.format).toBe("webp"); expect(m.exif).toBeUndefined();
      expect(r.out.includes(Buffer.from("SECRET-OWNER-NAME"))).toBe(false);
    }
    expect((await processImage(await png(), testMarkerScanner)).ok).toBe(true);
    expect((await processImage(await sharp(await png()).webp().toBuffer(), testMarkerScanner)).ok).toBe(true);
  });
  const reject = async (buf: Buffer, reason: string) => { const r = await processImage(buf, testMarkerScanner); expect(r.ok).toBe(false); expect(!r.ok && r.reason).toBe(reason); };
  it("rejects by REAL type: SVG, HTML, EXE, GIF, PDF - whatever they claim to be", async () => {
    await reject(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'), "UNSUPPORTED_TYPE");
    await reject(Buffer.from("<html><script>alert(1)</script></html>"), "UNSUPPORTED_TYPE");
    await reject(Buffer.concat([Buffer.from("MZ"), Buffer.alloc(200)]), "UNSUPPORTED_TYPE");
    await reject(Buffer.from("GIF89a" + "\u0001\u0000".repeat(20), "latin1"), "UNSUPPORTED_TYPE");
    await reject(Buffer.from("%PDF-1.7\n"), "UNSUPPORTED_TYPE");
    await reject(Buffer.alloc(0), "UNSUPPORTED_TYPE");
  });
  it("rejects corrupt/truncated images and oversized files", async () => {
    const good = await png(); await reject(good.subarray(0, 40), "INVALID_IMAGE");
    await reject(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(500, 7)]), "INVALID_IMAGE");
    await reject(Buffer.concat([good, Buffer.alloc(LIMITS.maxBytes)]), "TOO_LARGE");
  });
  it("rejects a decompression bomb (tiny file, huge pixel count) without decoding it", async () => {
    const bomb = await sharp({ create: { width: 6000, height: 5000, channels: 3, background: "#000" } }).png({ compressionLevel: 9 }).toBuffer();
    expect(bomb.length).toBeLessThan(LIMITS.maxBytes); // small on disk...
    await reject(bomb, "TOO_MANY_PIXELS"); // ...30 megapixels in memory
  });
  it("rejects animated images", async () => {
    const frames = await sharp({ create: { width: 20, height: 40, channels: 3, background: "#fff" } }).webp().toBuffer();
    const anim = await sharp(frames, { pages: -1 }).webp({ loop: 0, delay: [100, 100] }).toBuffer();
    const m = await sharp(anim).metadata();
    if ((m.pages ?? 1) > 1) await reject(anim, "ANIMATED");
  });
  it("strips polyglot tails: payload appended after a valid PNG does not survive", async () => {
    const poly = Buffer.concat([await png(), Buffer.from("<script>alert('polyglot')</script>")]);
    const r = await processImage(poly, testMarkerScanner);
    expect(r.ok && r.out.includes(Buffer.from("<script>"))).toBe(false);
  });
  it("flags an infected file and FAILS CLOSED when the scanner errors", async () => {
    const dirty = Buffer.concat([await png(), Buffer.from(TEST_MALWARE_MARKER)]);
    const a = await processImage(dirty, testMarkerScanner);
    expect(!a.ok && a.reason).toBe("INFECTED");
    const b = await processImage(await png(), failClosedScanner);
    expect(b).toEqual({ ok: false, reason: "SCAN_FAILED", final: false });
  });
});

describe("asset API", () => {
  let store: MemoryStore, api: Awaited<ReturnType<typeof startServer>>;
  let cA: { token: string }, cB: { token: string }, owner: { token: string };
  const upload = async (tok: string, t: string, bytes: Buffer, size = bytes.length) => {
    const init = await api.call(tok, "POST", `${S(t)}/assets`, { size });
    if (init.status !== 201) return { init } as any;
    const id = init.body.data.assetId;
    const put = await api.raw(tok, "PUT", `${S(t)}/assets/${id}/blob`, bytes);
    const fin = await api.call(tok, "POST", `${S(t)}/assets/${id}/finalize`);
    return { id, init, put, fin };
  };
  beforeAll(async () => {
    await resetAll(); await seedTenant("tA"); await seedTenant("tB");
    cA = await makeUser("a", { role: "client", tenantIds: ["tA"] });
    cB = await makeUser("b", { role: "client", tenantIds: ["tB"] });
    owner = await makeUser("o", { role: "owner", tenantIds: [] });
    store = new MemoryStore(); api = await startServer({ store, scanner: testMarkerScanner });
  });
  afterAll(async () => { await api.close(); });

  it("happy path: quarantine -> clean -> served as webp with safe headers; quarantine copy removed", async () => {
    const u = await upload(cA.token, "tA", await png());
    expect(u.fin.body.data.status).toBe("clean");
    expect(store.paths("quarantine")).toEqual([]);
    expect(store.paths("clean")).toEqual([`tA/${u.id}.webp`]);
    const f = await api.raw(cA.token, "GET", `${S("tA")}/assets/${u.id}/file`, null);
    expect(f.status).toBe(200); expect(f.contentType).toContain("image/webp");
    expect(f.headers.get("x-content-type-options")).toBe("nosniff");
    expect((await sharp(f.bytes).metadata()).format).toBe("webp");
  });
  it("ignores declared type/name: an HTML file sent as an 'image' is rejected and never served", async () => {
    const u = await upload(cA.token, "tA", Buffer.from("<html><script>alert(1)</script></html>"));
    expect(u.fin.body.data).toMatchObject({ status: "rejected", reason: "UNSUPPORTED_TYPE" });
    expect((await api.raw(cA.token, "GET", `${S("tA")}/assets/${u.id}/file`, null)).status).toBe(404);
  });
  it("infected upload is rejected and never reaches the clean zone", async () => {
    const u = await upload(cA.token, "tA", Buffer.concat([await png(), Buffer.from(TEST_MALWARE_MARKER)]));
    expect(u.fin.body.data).toMatchObject({ status: "rejected", reason: "INFECTED" });
    expect(store.paths("clean").some(p => p.includes(u.id))).toBe(false);
  });
  it("oversized declared size is refused up front; oversized body is refused by the server", async () => {
    expect((await api.call(cA.token, "POST", `${S("tA")}/assets`, { size: LIMITS.maxBytes + 1 })).status).toBe(413);
    const init = await api.call(cA.token, "POST", `${S("tA")}/assets`, { size: 1000 });
    const big = await api.raw(cA.token, "PUT", `${S("tA")}/assets/${init.body.data.assetId}/blob`, Buffer.alloc(LIMITS.maxBytes + 1024));
    expect(big.status).toBe(413);
  });
  it("cannot finalize twice, or upload twice to the same asset", async () => {
    const u = await upload(cA.token, "tA", await png());
    expect((await api.call(cA.token, "POST", `${S("tA")}/assets/${u.id}/finalize`)).status).toBe(409);
    expect((await api.raw(cA.token, "PUT", `${S("tA")}/assets/${u.id}/blob`, await png())).status).toBe(409);
  });
  it("enforces the open-upload cap (mass-upload protection)", async () => {
    await resetAll(); await seedTenant("tQ");
    const q = await makeUser("q", { role: "client", tenantIds: ["tQ"] });
    for (let i = 0; i < 10; i++) expect((await api.call(q.token, "POST", `${S("tQ")}/assets`, { size: 100 })).status).toBe(201);
    const r = await api.call(q.token, "POST", `${S("tQ")}/assets`, { size: 100 });
    expect(r.status).toBe(409); expect(r.body.error.code).toBe("TOO_MANY_OPEN_UPLOADS");
  });
  it("tenant isolation: A cannot touch, read, finalize or reference B's asset - even with the exact id", async () => {
    await resetAll(); await seedTenant("tA"); await seedTenant("tB");
    cA = await makeUser("a", { role: "client", tenantIds: ["tA"] }); cB = await makeUser("b", { role: "client", tenantIds: ["tB"] });
    const b = await upload(cB.token, "tB", await png());
    expect(b.fin.body.data.status).toBe("clean");
    // via B's tenant path
    for (const [m, p] of [["GET", `/assets/${b.id}`], ["GET", `/assets/${b.id}/file`], ["POST", `/assets/${b.id}/finalize`], ["DELETE", `/assets/${b.id}`]] as const)
      expect([403, 404]).toContain((await api.call(cA.token, m, `${S("tB")}${p}`)).status);
    // via A's own tenant path with B's id: not found there
    for (const [m, p] of [["GET", `/assets/${b.id}`], ["GET", `/assets/${b.id}/file`], ["DELETE", `/assets/${b.id}`]] as const)
      expect((await api.call(cA.token, m, `${S("tA")}${p}`)).status).toBe(404);
    expect((await api.raw(cA.token, "PUT", `${S("tA")}/assets/${b.id}/blob`, await png())).status).toBe(404);
    // referencing B's asset from A's draft is refused
    const r = await api.call(cA.token, "PUT", `${S("tA")}/draft`, { expectedVersion: 0, values: { hero: b.id } });
    expect(r.status).toBe(400); expect(r.body.error.code).toBe("INVALID_ASSET");
    // B's asset is untouched
    expect((await api.call(cB.token, "GET", `${S("tB")}/assets/${b.id}`)).body.data.status).toBe("clean");
  });
  it("image fields accept only clean assets of the same tenant; publish serves a clean reference", async () => {
    const bad = await upload(cA.token, "tA", Buffer.from("not an image"));
    expect((await api.call(cA.token, "PUT", `${S("tA")}/draft`, { expectedVersion: 0, values: { hero: bad.id } })).body.error.code).toBe("INVALID_ASSET");
    const good = await upload(cA.token, "tA", await png());
    expect((await api.call(cA.token, "PUT", `${S("tA")}/draft`, { expectedVersion: 0, values: { headline: "Hi", hero: good.id } })).status).toBe(200);
    expect((await api.call(cA.token, "POST", `${S("tA")}/publish`)).status).toBe(201);
    expect((await api.call(cA.token, "GET", `${S("tA")}/content`)).body.data.published.values.hero).toBe(good.id);
  });
  it("scanner outage: asset stays unpublishable (scan_failed), is not served, and can be retried when the scanner returns", async () => {
    await resetAll(); await seedTenant("tA");
    cA = await makeUser("a", { role: "client", tenantIds: ["tA"] });
    const down = await startServer({ store, scanner: failClosedScanner });
    try {
      const init = await down.call(cA.token, "POST", `${S("tA")}/assets`, { size: 200 });
      const id = init.body.data.assetId;
      await down.raw(cA.token, "PUT", `${S("tA")}/assets/${id}/blob`, await png());
      const fin = await down.call(cA.token, "POST", `${S("tA")}/assets/${id}/finalize`);
      expect(fin.body.data).toMatchObject({ status: "scan_failed", reason: "SCAN_FAILED" });
      expect((await down.raw(cA.token, "GET", `${S("tA")}/assets/${id}/file`, null)).status).toBe(404);
      expect((await down.call(cA.token, "PUT", `${S("tA")}/draft`, { expectedVersion: 0, values: { hero: id } })).body.error.code).toBe("INVALID_ASSET");
      expect(store.paths("clean").some(p => p.includes(id))).toBe(false);
      // scanner comes back: same asset can be finalized again
      const retry = await api.call(cA.token, "POST", `${S("tA")}/assets/${id}/finalize`);
      expect(retry.body.data.status).toBe("clean");
    } finally { await down.close(); }
  });
  it("frozen tenant cannot upload; soft delete hides the asset from use", async () => {
    owner = await makeUser("o2", { role: "owner", tenantIds: [] }); // earlier tests reset all accounts
    await api.call(owner.token, "POST", "/api/tenants/tA/freeze", { disabled: true });
    const r = await api.call(cA.token, "POST", `${S("tA")}/assets`, { size: 100 });
    expect(r.status).toBe(403); expect(r.body.error.code).toBe("EDITING_DISABLED");
    await api.call(owner.token, "POST", "/api/tenants/tA/freeze", { disabled: false });
    const u = await upload(cA.token, "tA", await png());
    expect((await api.call(cA.token, "DELETE", `${S("tA")}/assets/${u.id}`)).status).toBe(200);
    expect((await api.call(cA.token, "PUT", `${S("tA")}/draft`, { expectedVersion: 0, values: { hero: u.id } })).body.error.code).toBe("INVALID_ASSET");
    expect(store.paths("clean").some(p => p.includes(u.id))).toBe(true); // bytes kept for restore
  });
});
