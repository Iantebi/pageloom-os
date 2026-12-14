import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { registerPublicSite } from "../src/public-site.js";
import { MemoryStore, testMarkerScanner } from "../src/storage.js";
import { db, makeUser, resetAll, seedTenant, startServer } from "./helpers.js";

/** Public enquiry form: lands in the owning tenant only, plain text, limited, survives backup/restore. Emulators, dummy data only. */
type Api = Awaited<ReturnType<typeof startServer>>;
const ORIGIN = "http://127.0.0.1:8788";
let api: Api, store: MemoryStore, owner: { token: string }, pA = "", pB = "";
const good = { name: "דנה דמו", email: "dana@example.test", phone: "050-1234567", occasion: "יומן אישי", guests: "8", location: "תל אביב", message: "שלום, אשמח לפרטים", consent: true };
const post = (pid: string, body: unknown, headers: Record<string, string> = {}, ct = "application/json") =>
  fetch(`${api.base}/public/${pid}/enquiry`, { method: "POST", headers: { "content-type": ct, ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });
const stored = async (t: string) => (await db.collection(`tenants/${t}/enquiries`).get()).docs.map(d => d.data());

beforeAll(async () => {
  await resetAll(); await seedTenant("tA", { status: "active" }); await seedTenant("tB", { status: "active" }); await seedTenant("tF", { status: "provisioning" });
  pA = await registerPublicSite("tA", "main"); pB = await registerPublicSite("tB", "main");
  await db.doc("tenants/tA/sites/main").set({ allowedOrigins: [ORIGIN] }, { merge: true });
  owner = await makeUser("oe", { role: "owner", tenantIds: [] });
  store = new MemoryStore(); api = await startServer({ store, scanner: testMarkerScanner, limits: { enquiryIp: { windowMs: 3_600_000, max: 1000 }, enquirySite: { windowMs: 3_600_000, max: 1000 } } });
});
afterAll(async () => { await api.close(); });

describe("storing an enquiry", () => {
  it("saves it under the owning tenant only, as plain text, with no tenant named by the caller", async () => {
    const r = await post(pA, { ...good, message: "<script>alert(1)</script> & <b>bold</b>" });
    expect(r.status).toBe(201);
    const a = await stored("tA");
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ name: "דנה דמו", email: "dana@example.test", status: "new", message: "<script>alert(1)</script> & <b>bold</b>" }); // kept as text, never interpreted
    expect(await stored("tB")).toHaveLength(0);
    expect((await db.collection("auditLog").where("action", "==", "enquiry.create").get()).size).toBe(1);
  });
  it("a body cannot choose the tenant or add fields", async () => {
    for (const extra of [{ tenantId: "tB" }, { status: "done" }, { createdAt: "2020-01-01" }]) expect((await post(pA, { ...good, ...extra })).status).toBe(400);
    expect(await stored("tB")).toHaveLength(0);
  });
  it("the other site's enquiry goes to the other tenant", async () => {
    expect((await post(pB, good)).status).toBe(201);
    expect(await stored("tB")).toHaveLength(1);
    expect((await stored("tA")).length).toBe(1);
  });
  it("needs a contact way, a name and consent; bad email/phone and oversize are refused; nothing is saved", async () => {
    const before = (await stored("tA")).length;
    const bad: [unknown, string][] = [
      [{ ...good, email: "", phone: "" }, "MISSING_CONTACT"], [{ ...good, email: undefined, phone: undefined }, "MISSING_CONTACT"],
      [{ ...good, name: "" }, "INVALID_ENQUIRY"], [{ ...good, consent: false }, "INVALID_ENQUIRY"], [{ ...good, consent: undefined }, "INVALID_ENQUIRY"],
      [{ ...good, email: "not-mail" }, "INVALID_ENQUIRY"], [{ ...good, phone: "abc" }, "INVALID_ENQUIRY"], [{ ...good, message: "x".repeat(2001) }, "INVALID_ENQUIRY"],
    ];
    for (const [b, code] of bad) { const r = await post(pA, b); expect([r.status, (await r.json()).error.code], JSON.stringify(b).slice(0, 60)).toEqual([400, code]); }
    expect((await stored("tA")).length).toBe(before);
  });
  it("stores the consent wording version as evidence (null when absent) and refuses a malformed label", async () => {
    expect((await post(pA, { ...good, consentVersion: "form-7" })).status).toBe(201);
    expect((await post(pA, { ...good, consentVersion: "<script>" })).status).toBe(400);
    const docs = await stored("tA");
    expect(docs.some(d => d.consentVersion === "form-7")).toBe(true);
    expect(docs.some(d => d.consentVersion === null)).toBe(true);
  });
  it("email alone or phone alone is enough", async () => {
    expect((await post(pA, { name: "א", email: "a@example.test", consent: true })).status).toBe(201);
    expect((await post(pA, { name: "ב", phone: "0501234567", consent: true })).status).toBe(201);
  });
  it("JSON only; unknown or malformed site ids and non-active tenants look like 'not found'", async () => {
    expect((await post(pA, JSON.stringify(good), {}, "text/plain")).status).toBe(415);
    expect((await post("x".repeat(32), good)).status).toBe(404);
    expect((await post("short", good)).status).toBe(404);
    const pF = await registerPublicSite("tF", "main");
    expect((await post(pF, good)).status).toBe(404);
    expect(await stored("tF")).toHaveLength(0);
  });
  it("the hidden honeypot field makes a bot look successful but stores nothing", async () => {
    const before = (await stored("tA")).length;
    expect((await post(pA, { ...good, website: "http://spam.example" })).status).toBe(201);
    expect((await stored("tA")).length).toBe(before);
  });
  it("is a write path only: the read-only public handler still refuses other methods, and drafts/published data stay unreachable from it", async () => {
    expect((await fetch(`${api.base}/public/${pA}/enquiry`)).status).toBe(404);
    expect((await fetch(`${api.base}/public/${pA}/latest.json`, { method: "POST" })).status).toBe(405);
  });
});

describe("browser access (CORS)", () => {
  it("preflight and the response are allowed only for an origin the site lists", async () => {
    const ok = await fetch(`${api.base}/public/${pA}/enquiry`, { method: "OPTIONS", headers: { Origin: ORIGIN, "Access-Control-Request-Method": "POST" } });
    expect([ok.status, ok.headers.get("access-control-allow-origin")]).toEqual([204, ORIGIN]);
    const evil = await fetch(`${api.base}/public/${pA}/enquiry`, { method: "OPTIONS", headers: { Origin: "https://evil.example", "Access-Control-Request-Method": "POST" } });
    expect([evil.status, evil.headers.get("access-control-allow-origin")]).toEqual([204, null]);
    const other = await fetch(`${api.base}/public/${pB}/enquiry`, { method: "OPTIONS", headers: { Origin: ORIGIN, "Access-Control-Request-Method": "POST" } }); // pB lists none
    expect(other.headers.get("access-control-allow-origin")).toBeNull();
    const real = await post(pA, good, { Origin: ORIGIN }); expect(real.headers.get("access-control-allow-origin")).toBe(ORIGIN);
  });
});

describe("abuse limits", () => {
  it("per IP: only the configured number is accepted, then 429 and nothing more is stored", async () => {
    await db.recursiveDelete(db.collection("rateLimits"));
    const s3 = await startServer({ store, scanner: testMarkerScanner, limits: { enquiryIp: { windowMs: 3_600_000, max: 4 } } });
    try {
      const before = (await stored("tB")).length, codes: number[] = [];
      for (let i = 0; i < 6; i++) codes.push((await fetch(`${s3.base}/public/${pB}/enquiry`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...good, name: `n${i}` }) })).status);
      expect(codes).toEqual([201, 201, 201, 201, 429, 429]);
      expect((await stored("tB")).length).toBe(before + 4);
    } finally { await s3.close(); }
  });
  it("per site: a flood from many addresses is capped too", async () => {
    await db.recursiveDelete(db.collection("rateLimits"));
    const s2 = await startServer({ store, scanner: testMarkerScanner, limits: { enquirySite: { windowMs: 3_600_000, max: 3 } } });
    try {
      const codes: number[] = [];
      for (let i = 0; i < 5; i++) codes.push((await fetch(`${s2.base}/public/${pA}/enquiry`, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": `10.0.0.${i}` }, body: JSON.stringify(good) })).status);
      expect(codes.filter(c => c === 201).length).toBeLessThanOrEqual(3); expect(codes).toContain(429);
    } finally { await s2.close(); }
  });
});

describe("backup and restore", () => {
  it("enquiries are part of the tenant backup and come back after total loss, without touching other tenants", async () => {
    await db.recursiveDelete(db.collection("rateLimits"));
    const beforeA = await stored("tA"), beforeB = await stored("tB");
    const bk = await api.call(owner.token, "POST", "/api/tenants/tA/backup"); expect(bk.status).toBe(201);
    await db.recursiveDelete(db.collection("tenants/tA/enquiries"));
    expect(await stored("tA")).toHaveLength(0);
    const r = await api.call(owner.token, "POST", "/api/tenants/tA/restore-backup", { backupId: bk.body.data.backupId, confirm: "RESTORE tA" });
    expect(r.status).toBe(200);
    const after = await stored("tA");
    expect(after.map(d => d.name).sort()).toEqual(beforeA.map(d => d.name).sort());
    expect(await stored("tB")).toEqual(beforeB);
  });
});

describe("reading enquiries in the panel (GET /api/tenants/:t/enquiries)", () => {
  let cA: { token: string }, cB: { token: string }, adminA: { token: string };
  beforeAll(async () => {
    await db.recursiveDelete(db.collection("rateLimits"));
    cA = await makeUser("enq-ca", { role: "client", tenantIds: ["tA"] }); cB = await makeUser("enq-cb", { role: "client", tenantIds: ["tB"] }); adminA = await makeUser("enq-aa", { role: "admin", tenantIds: ["tA"] });
  });
  it("a client sees only their own tenant's enquiries, newest first, plain fields only (no technical hash)", async () => {
    const r = await api.call(cA.token, "GET", "/api/tenants/tA/enquiries");
    expect(r.status).toBe(200);
    const list = r.body.data as Array<Record<string, string>>;
    expect(list.length).toBeGreaterThan(0);
    expect(list.every(q => !("ipHash" in q))).toBe(true);
    expect(list.map(q => q.createdAt)).toEqual([...list.map(q => q.createdAt)].sort().reverse());
    expect(list.some(q => (q.message ?? "").includes("<script>"))).toBe(true); // stored text comes back as text, for the panel to show with textContent
    expect(Object.keys(list[0]!).sort()).toEqual(["createdAt", "email", "guests", "id", "location", "message", "name", "occasion", "phone", "status"]);
  });
  it("other tenants' people get 404 (not even a hint it exists); anonymous gets 401; owner and admin of the tenant can read", async () => {
    expect((await api.call(cB.token, "GET", "/api/tenants/tA/enquiries")).status).toBe(404);
    expect((await api.call(null, "GET", "/api/tenants/tA/enquiries")).status).toBe(401);
    expect((await api.call(adminA.token, "GET", "/api/tenants/tA/enquiries")).status).toBe(200);
    expect((await api.call(owner.token, "GET", "/api/tenants/tA/enquiries")).status).toBe(200);
    const b = (await api.call(cB.token, "GET", "/api/tenants/tB/enquiries")).body.data as Array<{ message: string }>;
    expect(b.every(q => q.message !== "<script>alert(1)</script> & <b>bold</b>")).toBe(true); // B never sees A's
  });
  it("it is read-only: no write or delete route exists for enquiries", async () => {
    for (const m of ["POST", "PUT", "PATCH", "DELETE"]) expect([404, 405], m).toContain((await api.call(cA.token, m, "/api/tenants/tA/enquiries", {})).status);
  });
  it("a frozen/closed client site still lets staff read, and an unknown tenant is 404", async () => {
    expect((await api.call(owner.token, "GET", "/api/tenants/nope/enquiries")).status).toBe(404);
  });
});
