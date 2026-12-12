import { createServer, type Server } from "node:net";
import type { AddressInfo } from "node:net";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { googleCallerAuthorizer } from "../src/caller-auth.js";
import { createClamdScanner } from "../src/clamav-scanner.js";
import { createRemoteProcessor, parseOutcome } from "../src/remote-processor.js";
import { createScanApp } from "../src/scan-service.js";
import { MemoryStore, TEST_MALWARE_MARKER, testMarkerScanner, type Zone } from "../src/storage.js";
import { createUploadSlots, type SigningBucket } from "../src/upload-url.js";
import { makeUser, resetAll, seedTenant, startServer } from "./helpers.js";

const png = () => sharp({ create: { width: 64, height: 48, channels: 3, background: "#2255aa" } }).png().toBuffer();
const S = (t: string) => `/api/tenants/${t}/sites/main`;
const ID = "0f0f0f0f-0f0f-4f0f-8f0f-0f0f0f0f0f0f";
const listen = (app: ReturnType<typeof createScanApp>) => new Promise<{ url: string; close: () => Promise<void> }>(res => {
  const s = app.listen(0, "127.0.0.1", () => res({ url: `http://127.0.0.1:${(s.address() as AddressInfo).port}`, close: () => new Promise<void>(r => s.close(() => r())) }));
});
/** Records every call, so tests can prove a refused request never touched a bucket. */
class SpyStore extends MemoryStore {
  calls: string[] = [];
  override async get(z: Zone, p: string, o?: { maxBytes?: number }) { this.calls.push(`get ${z}`); return super.get(z, p, o); }
  override async head(z: Zone, p: string) { this.calls.push(`head ${z}`); return super.head(z, p); }
  override async put(z: Zone, p: string, b: Buffer, c: string) { this.calls.push(`put ${z}`); return super.put(z, p, b, c); }
  override async delete(z: Zone, p: string) { this.calls.push(`delete ${z}`); return super.delete(z, p); }
}

describe("API + private scan service (the split used in the cloud)", () => {
  let scanStore: SpyStore, scan: Awaited<ReturnType<typeof listen>>, api: Awaited<ReturnType<typeof startServer>>, apiStore: MemoryStore, cA: { token: string };
  let callerOk = true, answer: ((real: () => Promise<Response>) => Promise<Response>) | null = null;
  const bucket: SigningBucket = { file: key => ({ getSignedUrl: async () => [`https://signed.example.test/${key}`] }) };
  const fetchSpy: typeof fetch = (i, init) => { const real = () => fetch(i, init); return answer ? answer(real) : real(); };

  beforeAll(async () => {
    await resetAll(); await seedTenant("tA");
    cA = await makeUser("a", { role: "client", tenantIds: ["tA"] });
    scanStore = new SpyStore(); apiStore = scanStore; // one in-memory world: the point here is the routing, E2-LIVE proved the bucket IAM
    scan = await listen(createScanApp({ store: scanStore, scanner: testMarkerScanner, authorizeCaller: async () => callerOk }));
    api = await startServer({
      store: apiStore, uploads: createUploadSlots({ bucket }),
      processor: createRemoteProcessor({ url: scan.url, getIdToken: async () => "fake-id-token-for-test", fetchImpl: fetchSpy, timeoutMs: 1500 }),
    });
  });
  afterAll(async () => { await api.close(); await scan.close(); });

  const upload = async (bytes: Buffer) => {
    const { assetId } = (await api.call(cA.token, "POST", `${S("tA")}/assets`, { size: bytes.length })).body.data;
    await scanStore.put("quarantine", `tA/${assetId}`, bytes, "application/octet-stream");
    return assetId as string;
  };
  const finalize = (id: string) => api.call(cA.token, "POST", `${S("tA")}/assets/${id}/finalize`);

  it("a clean image is processed BY THE SCAN SERVICE: clean copy exists, quarantine copy gone, the API serves it", async () => {
    callerOk = true; answer = null; scanStore.calls = [];
    const id = await upload(await png()), r = await finalize(id);
    expect(r.body.data).toMatchObject({ status: "clean", width: 64, height: 48 });
    expect(scanStore.calls).toEqual(expect.arrayContaining(["head quarantine", "get quarantine", "put clean", "delete quarantine"]));
    expect(await scanStore.head("quarantine", `tA/${id}`)).toBeNull();
    expect((await api.raw(cA.token, "GET", `${S("tA")}/assets/${id}/file`, null)).status).toBe(200);
  });

  it("a malware-marked file is rejected and never reaches clean (the quarantined original is kept, as before the split)", async () => {
    callerOk = true; answer = null;
    const id = await upload(Buffer.concat([await png(), Buffer.from(TEST_MALWARE_MARKER)])), r = await finalize(id);
    expect(r.body.data).toMatchObject({ status: "rejected", reason: "INFECTED" });
    expect(await scanStore.head("clean", `tA/${id}.webp`)).toBeNull();
    expect(await scanStore.head("quarantine", `tA/${id}`)).not.toBeNull();
  });

  it("FAIL CLOSED: caller refused (403), service down, timeout, 500 and garbage answers all end as scan_failed with nothing published", async () => {
    const cases: [string, () => void][] = [
      ["caller refused", () => { callerOk = false; answer = null; }],
      ["server error", () => { callerOk = true; answer = async () => new Response("boom", { status: 500 }); }],
      ["garbage answer", () => { callerOk = true; answer = async () => new Response(JSON.stringify({ outcome: "clean" }), { status: 200 }); }], // clean without dimensions
      ["unknown outcome", () => { callerOk = true; answer = async () => new Response(JSON.stringify({ outcome: "approved" }), { status: 200 }); }],
      ["timeout", () => { callerOk = true; answer = () => new Promise<Response>((_, rej) => setTimeout(() => rej(new Error("late")), 5000)); }],
      ["network error", () => { callerOk = true; answer = async () => { throw new Error("ECONNREFUSED"); }; }],
    ];
    for (const [name, arm] of cases) {
      const id = await upload(await png()); arm();
      const r = await finalize(id);
      expect(r.body.data, name).toMatchObject({ status: "scan_failed", reason: "SCAN_FAILED" });
      expect(await scanStore.head("clean", `tA/${id}.webp`), name).toBeNull();
      expect(await scanStore.head("quarantine", `tA/${id}`), `${name}: stays quarantined`).not.toBeNull();
    }
    callerOk = true; answer = null;
  });

  it("a failed finalize can be retried and then succeeds", async () => {
    const id = await upload(await png());
    callerOk = false; expect((await finalize(id)).body.data.status).toBe("scan_failed");
    callerOk = true; expect((await finalize(id)).body.data.status).toBe("clean");
  });
});

describe("scan service request handling", () => {
  const good = { tenantId: "tA", assetId: ID, limit: 1000, checkHead: true };
  const make = (ok: boolean, store = new SpyStore()) => ({ store, svc: listen(createScanApp({ store, scanner: testMarkerScanner, authorizeCaller: async () => ok })) });
  const post = async (url: string, body: unknown) => fetch(`${url}/scan`, { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer x" }, body: JSON.stringify(body) });

  it("an unauthorized caller gets 403 and NO bucket is touched, even with a valid body", async () => {
    const { store, svc } = make(false), s = await svc;
    expect((await post(s.url, good)).status).toBe(403); expect(store.calls).toEqual([]);
    expect((await fetch(`${s.url}/scan`, { method: "POST" })).status).toBe(403); await s.close();
  });
  it("strict validation: path tricks, extra fields, oversize limit and non-JSON are 400 and touch nothing", async () => {
    const { store, svc } = make(true), s = await svc;
    for (const b of [{ ...good, tenantId: "../tB" }, { ...good, tenantId: "tA/x" }, { ...good, assetId: "../../x" }, { ...good, limit: 6 * 1024 * 1024 }, { ...good, limit: 0 }, { ...good, extra: 1 }, { ...good, checkHead: "yes" }, {}])
      expect((await post(s.url, b)).status, JSON.stringify(b)).toBe(400);
    expect(store.calls).toEqual([]); await s.close();
  });
  it("an internal error answers 500 with no detail; healthz and unknown routes leak nothing", async () => {
    const store = new SpyStore(); store.head = async () => { throw new Error("secret-internal-detail bucket-name"); };
    const s = await listen(createScanApp({ store, scanner: testMarkerScanner, authorizeCaller: async () => true }));
    const r = await post(s.url, good); expect(r.status).toBe(500); expect(await r.text()).not.toMatch(/secret|bucket/);
    expect(await (await fetch(`${s.url}/healthz`)).json()).toEqual({ ok: true });
    expect((await fetch(`${s.url}/anything`)).status).toBe(404); await s.close();
  });
});

describe("caller authorization (Google ID token)", () => {
  const tok = "Bearer " + "a".repeat(40);
  const mk = (p: { email?: string; email_verified?: boolean } | undefined, seen: string[] = []) => googleCallerAuthorizer({ audience: "https://scan.example.test", allowedEmail: "portal-api@x.iam.gserviceaccount.com", verify: async (_t, aud) => { seen.push(aud); return p; } });
  it("accepts only the one account, verified, with this service as audience", async () => {
    const seen: string[] = [];
    expect(await mk({ email: "portal-api@x.iam.gserviceaccount.com", email_verified: true }, seen)(tok)).toBe(true);
    expect(seen).toEqual(["https://scan.example.test"]);
    expect(await mk({ email: "portal-scan@x.iam.gserviceaccount.com", email_verified: true })(tok)).toBe(false);
    expect(await mk({ email: "portal-api@x.iam.gserviceaccount.com", email_verified: false })(tok)).toBe(false);
    expect(await mk({ email_verified: true })(tok)).toBe(false);
    expect(await mk(undefined)(tok)).toBe(false);
  });
  it("rejects a missing/odd header, and a verifier that throws (bad signature, wrong audience)", async () => {
    const a = mk({ email: "portal-api@x.iam.gserviceaccount.com", email_verified: true });
    for (const h of [undefined, "", "Basic abc", "Bearer short", "Bearer " + "a".repeat(40) + " x"]) expect(await a(h)).toBe(false);
    const thrower = googleCallerAuthorizer({ audience: "a", allowedEmail: "b", verify: async () => { throw new Error("Wrong recipient"); } });
    expect(await thrower(tok)).toBe(false);
  });
});

describe("remote processor and its answer parsing", () => {
  it("refuses a non-https scan URL (loopback http is allowed for tests only)", () => {
    expect(() => createRemoteProcessor({ url: "http://scan.example.test", getIdToken: async () => "t" })).toThrow();
    expect(() => createRemoteProcessor({ url: "http://127.0.0.1:1", getIdToken: async () => "t" })).not.toThrow();
    expect(() => createRemoteProcessor({ url: "https://scan.example.test", getIdToken: async () => "t" })).not.toThrow();
  });
  it("a token failure is a scan failure, and only well-formed outcomes are accepted", async () => {
    const p = createRemoteProcessor({ url: "http://127.0.0.1:1", getIdToken: async () => { throw new Error("no metadata server"); } });
    expect(await p({ tenantId: "tA", assetId: ID, limit: 10, checkHead: true })).toEqual({ outcome: "scan_failed", reason: "SCAN_FAILED" });
    expect(parseOutcome({ outcome: "clean", width: 1, height: 2, outBytes: 3 })).toMatchObject({ outcome: "clean" });
    for (const bad of [null, "x", {}, { outcome: "clean", width: -1, height: 1, outBytes: 1 }, { outcome: "clean", width: "1", height: 1, outBytes: 1 }, { outcome: "rejected" }, { outcome: "rejected", reason: "x".repeat(41) }, { outcome: "upload_missing", size: -5 }])
      expect(parseOutcome(bad), JSON.stringify(bad)).toBeNull();
  });
});

describe("clamd scanner (against a fake clamd on loopback)", () => {
  const fake = (reply: string | null, hang = false) => new Promise<{ port: number; got: Buffer[]; close: () => void; srv: Server }>(res => {
    const got: Buffer[] = [];
    const srv = createServer(s => { s.on("data", c => { got.push(c); if (!hang && c.subarray(c.length - 4).equals(Buffer.alloc(4))) { if (reply !== null) s.write(reply + "\0"); s.end(); } }); }).listen(0, "127.0.0.1", () => res({ port: (srv.address() as AddressInfo).port, got, srv, close: () => srv.close() }));
  });
  it("OK -> clean; FOUND -> infected with the signature; the stream is framed per the INSTREAM protocol", async () => {
    const ok = await fake("stream: OK"); expect(await createClamdScanner({ port: ok.port }).scan(Buffer.from("hello"))).toEqual({ verdict: "clean" });
    const all = Buffer.concat(ok.got); expect(all.subarray(0, 10).toString()).toBe("zINSTREAM\0"); ok.close();
    const bad = await fake("stream: Eicar-Test-Signature FOUND"); expect(await createClamdScanner({ port: bad.port }).scan(Buffer.from("x"))).toEqual({ verdict: "infected", signature: "Eicar-Test-Signature" }); bad.close();
  });
  it("THROWS (never 'clean') on an error reply, an empty reply, a timeout and a refused connection", async () => {
    for (const r of ["INSTREAM size limit exceeded. ERROR", "", "stream: OK trailing", "stream: x ERROR"]) { const f = await fake(r); await expect(createClamdScanner({ port: f.port }).scan(Buffer.from("x")), r).rejects.toThrow(); f.close(); }
    const h = await fake(null, true); await expect(createClamdScanner({ port: h.port, timeoutMs: 200 }).scan(Buffer.from("x"))).rejects.toThrow(/timeout/); h.close();
    const dead = await fake("stream: OK"); const port = dead.port; dead.close();
    await expect(createClamdScanner({ port, timeoutMs: 500 }).scan(Buffer.from("x"))).rejects.toThrow();
  });
});
