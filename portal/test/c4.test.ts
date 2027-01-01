import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { authorize } from "../src/authorize.js";
import { hasSecondFactor } from "../src/http.js";
import { MemoryStore, testMarkerScanner, type Zone } from "../src/storage.js";
import { provisionTenant, runIsolationSelfCheck } from "../src/tenants.js";
import { auth, db, makeUser, resetAll, schema, seedTenant, signIn, startServer } from "./helpers.js";

const png = () => sharp({ create: { width: 64, height: 48, channels: 3, background: "#2255aa" } }).png().toBuffer();
const S = (t: string) => `/api/tenants/${t}/sites/main`;
type Api = Awaited<ReturnType<typeof startServer>>;

/** Store whose writes can be made to fail, to prove publish fails safe. */
class FlakyStore extends MemoryStore {
  failWhen: ((zone: Zone, path: string) => boolean) | null = null;
  override async put(zone: Zone, path: string, data: Buffer, ct: string) { if (this.failWhen?.(zone, path)) throw new Error("injected storage failure"); return super.put(zone, path, data, ct); }
}
async function upload(api: Api, tok: string, t: string, bytes: Buffer) {
  const init = await api.call(tok, "POST", `${S(t)}/assets`, { size: bytes.length }), id = init.body.data.assetId as string;
  await api.raw(tok, "PUT", `${S(t)}/assets/${id}/blob`, bytes);
  expect((await api.call(tok, "POST", `${S(t)}/assets/${id}/finalize`)).body.data.status).toBe("clean");
  return id;
}

describe("MFA policy (owner/admin need a second factor)", () => {
  let strict: Api, withMfa: Api, owner: { token: string }, admin: { token: string }, client: { token: string };
  beforeAll(async () => {
    await resetAll(); await seedTenant("tA");
    owner = await makeUser("o", { role: "owner", tenantIds: [] }); admin = await makeUser("ad", { role: "admin", tenantIds: ["tA"] }); client = await makeUser("c", { role: "client", tenantIds: ["tA"] });
    strict = await startServer({ mfaMode: "staff" });
    withMfa = await startServer({ mfaMode: "staff", verify: async t => ({ ...(await auth.verifyIdToken(t, true)), firebase: { sign_in_provider: "password", identities: {}, sign_in_second_factor: "totp" } }) });
  });
  afterAll(async () => { await strict.close(); await withMfa.close(); });
  it("detects the second-factor claim", () => {
    expect(hasSecondFactor({ firebase: { sign_in_second_factor: "totp" } })).toBe(true);
    expect(hasSecondFactor({ firebase: {} })).toBe(false); expect(hasSecondFactor({})).toBe(false);
  });
  it("owner and admin without MFA are refused on every tenant action; client is not affected", async () => {
    for (const u of [owner, admin]) { const r = await strict.call(u.token, "GET", `${S("tA")}/content`); expect(r.status).toBe(403); expect(r.body.error.code).toBe("MFA_REQUIRED"); }
    expect((await strict.call(owner.token, "POST", "/api/tenants", { name: "x", idempotencyKey: "abcdefgh1", schema: { a: { type: "text", maxLength: 5, clientEditable: true } } })).body.error.code).toBe("MFA_REQUIRED");
    expect((await strict.call(client.token, "GET", `${S("tA")}/content`)).status).toBe(200);
  });
  it("/api/me tells the UI that MFA enrollment is needed", async () => {
    expect((await strict.call(owner.token, "GET", "/api/me")).body.data.mfaRequired).toBe(true);
    expect((await strict.call(client.token, "GET", "/api/me")).body.data.mfaRequired).toBe(false);
  });
  it("with a second factor in the token, staff is allowed", async () => {
    expect((await withMfa.call(owner.token, "GET", `${S("tA")}/content`)).status).toBe(200);
    expect((await withMfa.call(admin.token, "GET", `${S("tA")}/content`)).status).toBe(200);
  });
});

describe("rate limiting", () => {
  let api: Api;
  beforeAll(async () => { await resetAll(); await seedTenant("tA"); api = await startServer({ limits: { api: { windowMs: 60_000, max: 5 }, inviteClaim: { windowMs: 60_000, max: 3 } } }); });
  afterAll(async () => { await api.close(); });
  it("throttles repeated invitation guesses (per user and IP), then answers 429 with Retry-After", async () => {
    const u = await makeUser("guesser", null);
    const codes: number[] = [];
    for (let i = 0; i < 5; i++) codes.push((await api.call(u.token, "POST", "/api/invitations/claim", { token: "A".repeat(43) })).status);
    expect(codes).toEqual([400, 400, 400, 429, 429]);
  });
  it("keeps the limit when one user sends many requests at the same time", async () => {
    const c = await makeUser("parallel", { role: "client", tenantIds: ["tA"] });
    const codes = await Promise.all(Array.from({ length: 100 }, () => api.call(c.token, "GET", `${S("tA")}/content`).then(r => r.status)));
    expect(codes.filter(x => x === 200).length).toBeLessThanOrEqual(5);
    expect(codes.filter(x => x !== 200 && x !== 429)).toEqual([]);
  }, 60_000);
  it("throttles general API use per user and records it", async () => {
    const c = await makeUser("busy", { role: "client", tenantIds: ["tA"] });
    const codes: number[] = [];
    for (let i = 0; i < 7; i++) codes.push((await api.call(c.token, "GET", `${S("tA")}/content`)).status);
    expect(codes.slice(0, 5).every(x => x === 200)).toBe(true); expect(codes.slice(5)).toEqual([429, 429]);
    expect((await db.collection("auditLog").where("action", "==", "ratelimit.api").get()).size).toBeGreaterThan(0);
  });
});

describe("tenant provisioning (owner-only, idempotent, self-checked)", () => {
  let api: Api, owner: { token: string }, admin: { token: string }, client: { token: string };
  const def = { name: "מספרת דמו חדשה", idempotencyKey: "provision-key-0001", schema: { headline: { type: "text", maxLength: 60, required: true, clientEditable: true }, hero: { type: "image", maxLength: 0, clientEditable: true } } };
  beforeAll(async () => {
    await resetAll(); await seedTenant("tA"); await seedTenant("tB");
    owner = await makeUser("o", { role: "owner", tenantIds: [] }); admin = await makeUser("ad", { role: "admin", tenantIds: ["tA"] }); client = await makeUser("c", { role: "client", tenantIds: ["tA"] });
    api = await startServer();
  });
  afterAll(async () => { await api.close(); });
  it("only the owner may open a client", async () => {
    expect((await api.call(admin.token, "POST", "/api/tenants", def)).status).toBe(403);
    expect((await api.call(client.token, "POST", "/api/tenants", def)).status).toBe(403);
  });
  it("rejects malformed definitions", async () => {
    for (const bad of [{ ...def, name: "<b>x</b>" }, { ...def, idempotencyKey: "short" }, { ...def, schema: {} }, { ...def, schema: { "bad name": { type: "text", maxLength: 5, clientEditable: true } } }, { ...def, schema: { a: { type: "html", maxLength: 5, clientEditable: true } } }, { ...def, extra: 1 }])
      expect((await api.call(owner.token, "POST", "/api/tenants", bad)).status).toBe(400);
  });
  let newId = "";
  it("creates an active tenant after the isolation self-check, and retries are idempotent", async () => {
    const r = await api.call(owner.token, "POST", "/api/tenants", def);
    expect(r.status).toBe(201); expect(r.body.data.status).toBe("active"); expect(r.body.data.checks).toBe(2 /* tenants */ * 2 /* roles */ * 16 /* actions: 10 portal + 6 feedback */);
    newId = r.body.data.tenantId;
    const again = await api.call(owner.token, "POST", "/api/tenants", def);
    expect(again.body.data).toMatchObject({ tenantId: newId, reused: true });
    expect((await db.collection("tenants").get()).size).toBe(3);
    expect((await db.collection("auditLog").where("action", "==", "tenant.provision").get()).size).toBe(1);
  });
  it("end-to-end onboarding: invite -> claim -> new client is isolated from every other tenant (both directions)", async () => {
    const inv = await api.call(owner.token, "POST", `/api/tenants/${newId}/invitations`, { email: "New.Client@Example.test" });
    expect(inv.status).toBe(201);
    const u = await auth.createUser({ email: "new.client@example.test", password: "Dummy-pass-123!", emailVerified: true });
    const tok = await signIn("new.client@example.test");
    const claim = await api.call(tok, "POST", "/api/invitations/claim", { token: inv.body.data.token });
    expect(claim.body.data.tenantId).toBe(newId);
    expect((await db.doc(`members/${u.uid}`).get()).data()).toEqual({ role: "client", tenantIds: [newId] });
    expect((await api.call(tok, "GET", `${S(newId)}/content`)).status).toBe(200);
    for (const t of ["tA", "tB"]) for (const [m, p] of [["GET", `${S(t)}/content`], ["PUT", `${S(t)}/draft`], ["POST", `${S(t)}/publish`], ["GET", `/api/tenants/${t}/audit`]] as const) expect([403, 404]).toContain((await api.call(tok, m, p, m === "PUT" ? { expectedVersion: 0, values: {} } : undefined)).status);
    expect((await api.call(client.token, "GET", `${S(newId)}/content`)).status).toBe(404); // tA's client -> new tenant
    expect((await api.call(tok, "GET", "/api/me")).body.data.tenants.map((t: any) => t.id)).toEqual([newId]);
  });
  it("a failing self-check leaves the tenant inactive and invisible (fail closed)", async () => {
    const leaky = async () => ({ ok: true as const });
    await expect(runIsolationSelfCheck("anything", leaky as never)).rejects.toMatchObject({ code: "ISOLATION_CHECK_FAILED" });
    await expect(provisionTenant("owner-x", { ...def, idempotencyKey: "provision-key-0002" }, leaky as never)).rejects.toMatchObject({ code: "ISOLATION_CHECK_FAILED" });
    const stuck = (await db.collection("tenants").where("status", "==", "provisioning").get()).docs[0]!;
    const asClient = { uid: "x", role: "client" as const, member: { role: "client" as const, tenantIds: [stuck.id] }, mfaOk: true };
    expect((await authorize(asClient, "content.read", stuck.id)).ok).toBe(false); // invisible until activated
  });
});

describe("invitations", () => {
  let api: Api, owner: { token: string }, admin: { token: string }, client: { token: string };
  const mk = async (email: string, verified = true) => { const u = await auth.createUser({ email, password: "Dummy-pass-123!", emailVerified: verified }); return { uid: u.uid, token: await signIn(email) }; };
  beforeAll(async () => {
    await resetAll(); await seedTenant("tA"); await seedTenant("tB");
    owner = await makeUser("o", { role: "owner", tenantIds: [] }); admin = await makeUser("ad", { role: "admin", tenantIds: ["tA"] }); client = await makeUser("c", { role: "client", tenantIds: ["tA"] });
    api = await startServer();
  });
  afterAll(async () => { await api.close(); });
  it("who may invite: owner, admin of that tenant; never a client or an admin of another tenant", async () => {
    expect((await api.call(admin.token, "POST", `/api/tenants/tA/invitations`, { email: "x1@example.test" })).status).toBe(201);
    expect((await api.call(admin.token, "POST", `/api/tenants/tB/invitations`, { email: "x2@example.test" })).status).toBe(404);
    expect((await api.call(client.token, "POST", `/api/tenants/tA/invitations`, { email: "x3@example.test" })).status).toBe(403);
    expect((await api.call(owner.token, "POST", `/api/tenants/tA/invitations`, { email: "not-an-email" })).status).toBe(400);
  });
  it("stores only a hash of the token", async () => {
    const t = (await api.call(owner.token, "POST", `/api/tenants/tA/invitations`, { email: "hash@example.test" })).body.data.token as string;
    for (const d of (await db.collection("invitations").get()).docs) { expect(d.id).not.toBe(t); expect(JSON.stringify(d.data())).not.toContain(t); expect(d.data()).not.toHaveProperty("token"); }
  });
  it("claim succeeds once, only for the invited verified email, and never changes an existing membership", async () => {
    const t = (await api.call(owner.token, "POST", `/api/tenants/tB/invitations`, { email: "invitee@example.test" })).body.data.token as string;
    const wrong = await mk("someone.else@example.test"), unverified = await mk("invitee-unverified@example.test", false);
    expect((await api.call(wrong.token, "POST", "/api/invitations/claim", { token: t })).body.error.code).toBe("INVALID_INVITATION");
    const own = (await api.call(owner.token, "POST", `/api/tenants/tB/invitations`, { email: "c@example.test" })).body.data.token as string;
    expect((await api.call(client.token, "POST", "/api/invitations/claim", { token: own })).status).toBe(400); // existing member: no tenant hop
    expect((await api.call(unverified.token, "POST", "/api/invitations/claim", { token: t })).status).toBe(400);
    const me = await mk("invitee@example.test");
    expect((await api.call(me.token, "POST", "/api/invitations/claim", { token: t })).status).toBe(200);
    const other = await mk("another.person@example.test");
    expect((await api.call(other.token, "POST", "/api/invitations/claim", { token: t })).status).toBe(400); // single use: nobody else can redeem it
    expect((await db.doc(`members/${me.uid}`).get()).data()).toEqual({ role: "client", tenantIds: ["tB"] });
    const stillA = (await db.collection("members").get()).docs.find(d => d.data().tenantIds?.[0] === "tA" && d.data().role === "client");
    expect(stillA).toBeTruthy(); // tA's client was not moved to tB
  });
  it("expired and unknown tokens are refused with the same generic answer", async () => {
    const t = (await api.call(owner.token, "POST", `/api/tenants/tA/invitations`, { email: "late@example.test" })).body.data.token as string;
    for (const d of (await db.collection("invitations").where("email", "==", "late@example.test").get()).docs) await d.ref.update({ expiresAt: new Date(Date.now() - 1000).toISOString() });
    const late = await mk("late@example.test");
    const a = await api.call(late.token, "POST", "/api/invitations/claim", { token: t }), b = await api.call(late.token, "POST", "/api/invitations/claim", { token: "B".repeat(43) });
    expect(a.status).toBe(400); expect(a.body).toEqual(b.body);
  });
});

describe("invitation claim replay (answer lost)", () => {
  let api: Api, owner: { token: string };
  beforeAll(async () => { await resetAll(); await seedTenant("tA"); await seedTenant("tB"); owner = await makeUser("o", { role: "owner", tenantIds: [] }); api = await startServer(); });
  afterAll(async () => { await api.close(); });
  const mk = async (email: string) => { const u = await auth.createUser({ email, password: "Dummy-pass-123!", emailVerified: true }); return { uid: u.uid, token: await signIn(email) }; };
  it("a claim whose answer was lost can be repeated by the SAME account only, and changes nothing", async () => {
    const t = (await api.call(owner.token, "POST", `/api/tenants/tB/invitations`, { email: "replay@example.test" })).body.data.token as string;
    const me = await mk("replay@example.test");
    expect((await api.call(me.token, "POST", "/api/invitations/claim", { token: t })).status).toBe(200);        // the server took it (the answer is "lost")
    const inv = async () => (await db.collection("invitations").where("email", "==", "replay@example.test").get()).docs[0]!.data();
    const before = { inv: await inv(), member: (await db.doc(`members/${me.uid}`).get()).data() };
    const again = await api.call(me.token, "POST", "/api/invitations/claim", { token: t });
    expect(again.status).toBe(200); expect(again.body.data).toEqual({ tenantId: "tB" });                          // retry = success
    expect({ inv: await inv(), member: (await db.doc(`members/${me.uid}`).get()).data() }).toEqual(before);   // nothing written the second time
    // not the same account, not the same e-mail, not the same membership: still the generic refusal
    const other = await mk("replay.other@example.test");
    expect((await api.call(other.token, "POST", "/api/invitations/claim", { token: t })).status).toBe(400);
    const sameUidNewMail = { ...me };                                                                           // membership moved elsewhere: replay no longer matches
    await db.doc(`members/${me.uid}`).update({ tenantIds: ["tA"] });
    expect((await api.call(sameUidNewMail.token, "POST", "/api/invitations/claim", { token: t })).status).toBe(400);
    await db.doc(`members/${me.uid}`).update({ tenantIds: ["tB"], role: "admin" });
    expect((await api.call(me.token, "POST", "/api/invitations/claim", { token: t })).status).toBe(400);        // role changed: not the membership this claim created
    await db.doc(`members/${me.uid}`).update({ tenantIds: ["tB"], role: "client" });
    // an expired or still-pending invitation of someone else is never "replayed"
    const t2 = (await api.call(owner.token, "POST", `/api/tenants/tB/invitations`, { email: "replay2@example.test" })).body.data.token as string;
    expect((await api.call(me.token, "POST", "/api/invitations/claim", { token: t2 })).status).toBe(400);
  });
});

describe("publishing artifacts and failing safe", () => {
  let api: Api, store: FlakyStore, client: { token: string }, owner: { token: string };
  beforeAll(async () => {
    await resetAll(); await seedTenant("tA");
    client = await makeUser("c", { role: "client", tenantIds: ["tA"] }); owner = await makeUser("o", { role: "owner", tenantIds: [] });
    store = new FlakyStore(); api = await startServer({ store, scanner: testMarkerScanner });
  });
  afterAll(async () => { await api.close(); });
  const draft = async (values: Record<string, string>) => { const v = (await api.call(client.token, "GET", `${S("tA")}/content`)).body.data.draft.version; return api.call(client.token, "PUT", `${S("tA")}/draft`, { expectedVersion: v, values }); };
  const published = async () => (await api.call(client.token, "GET", `${S("tA")}/content`)).body.data.published;
  const pointer = async () => JSON.parse((await store.get("published", "tA/main/latest.json"))?.toString() ?? "null");

  it("publish writes a self-contained snapshot + private image copy, then the pointer", async () => {
    const asset = await upload(api, client.token, "tA", await png());
    await draft({ headline: "Hello", hero: asset });
    expect((await api.call(client.token, "POST", `${S("tA")}/publish`)).body.data.version).toBe(1);
    expect(store.paths("published").sort()).toEqual(["tA/main/latest.json", "tA/main/v1.json", `tA/main/v1/${asset}.webp`]);
    const v1 = JSON.parse((await store.get("published", "tA/main/v1.json"))!.toString());
    expect(v1.values.headline).toBe("Hello"); expect(v1.values.hero.path).toBe(`v1/${asset}.webp`);
    expect(JSON.stringify(v1)).not.toMatch(/uid|ownerUid|tenant/i); // nothing internal leaks into the public artifact
    expect(await pointer()).toEqual({ version: 1, path: "v1.json" });
  });
  it("deleting the asset afterwards does not break the published copy; restore still works", async () => {
    const hero = (await published()).values.hero as string;
    expect((await api.call(client.token, "DELETE", `${S("tA")}/assets/${hero}`)).body.error.code).toBe("ASSET_IN_USE"); // still live: refused
    await draft({ headline: "Second", hero: "" }); expect((await api.call(client.token, "POST", `${S("tA")}/publish`)).body.data.version).toBe(2);
    expect((await api.call(client.token, "DELETE", `${S("tA")}/assets/${hero}`)).status).toBe(200);
    expect(store.has("published", `tA/main/v1/${hero}.webp`)).toBe(true); // the published copy is independent of the asset record
    expect((await api.call(client.token, "POST", `${S("tA")}/restore/1`)).body.data.version).toBe(3);
    expect((await api.call(client.token, "GET", `${S("tA")}/assets/${hero}`)).body.data.status).toBe("clean"); // restore revived it
    expect(store.has("published", `tA/main/v3/${hero}.webp`)).toBe(true);
  });
  it("storage failure during publish: live site unchanged, failed version hidden, next publish works", async () => {
    const before = await published(), ptr = await pointer();
    await draft({ headline: "Will fail" });
    store.failWhen = (zone, path) => zone === "published" && path.endsWith(".json") && !path.endsWith("latest.json");
    const r = await api.call(client.token, "POST", `${S("tA")}/publish`);
    expect(r.status).toBe(502); expect(r.body.error.code).toBe("PUBLISH_FAILED");
    store.failWhen = null;
    expect((await published()).version).toBe(before.version); expect(await pointer()).toEqual(ptr);
    expect((await api.call(client.token, "GET", `${S("tA")}/versions`)).body.data.map((v: any) => v.version)).not.toContain(4);
    expect((await api.call(client.token, "POST", `${S("tA")}/publish`)).body.data.version).toBe(5); // a version number is never reused
  });
  it("pointer failure is reported explicitly; the missing-file case refuses to publish", async () => {
    await draft({ headline: "Pointer" });
    store.failWhen = (_z, path) => path.endsWith("latest.json");
    const r = await api.call(client.token, "POST", `${S("tA")}/publish`);
    expect(r.status).toBe(502); expect(r.body.error.code).toBe("POINTER_FAILED");
    store.failWhen = null;
    const asset = await upload(api, client.token, "tA", await png());
    await draft({ hero: asset }); await store.delete("clean", `tA/${asset}.webp`);
    const live = (await published()).version;
    const miss = await api.call(client.token, "POST", `${S("tA")}/publish`);
    expect(miss.status).toBe(409); expect(miss.body.error.code).toBe("ASSET_MISSING");
    expect((await published()).version).toBe(live);
  });
});

describe("single-tenant backup and restore", () => {
  let api: Api, store: MemoryStore, owner: { token: string }, admin: { token: string }, cA: { token: string }, cB: { token: string }, cC: { token: string };
  let backupId = "", assetA = "";
  const publishAs = async (tok: string, t: string, headline: string) => {
    const v = (await api.call(tok, "GET", `${S(t)}/content`)).body.data.draft.version;
    expect((await api.call(tok, "PUT", `${S(t)}/draft`, { expectedVersion: v, values: { headline } })).status).toBe(200);
    return (await api.call(tok, "POST", `${S(t)}/publish`)).body.data.version as number;
  };
  const content = async (tok: string, t: string) => (await api.call(tok, "GET", `${S(t)}/content`)).body.data;
  beforeAll(async () => {
    await resetAll(); for (const t of ["tA", "tB", "tC"]) await seedTenant(t);
    owner = await makeUser("o", { role: "owner", tenantIds: [] }); admin = await makeUser("ad", { role: "admin", tenantIds: ["tA"] });
    cA = await makeUser("ca", { role: "client", tenantIds: ["tA"] }); cB = await makeUser("cb", { role: "client", tenantIds: ["tB"] }); cC = await makeUser("cc", { role: "client", tenantIds: ["tC"] });
    store = new MemoryStore(); api = await startServer({ store, scanner: testMarkerScanner });
    assetA = await upload(api, cA.token, "tA", await png());
    await api.call(cA.token, "PUT", `${S("tA")}/draft`, { expectedVersion: 0, values: { headline: "A original", hero: assetA } });
    await api.call(cA.token, "POST", `${S("tA")}/publish`);
    await publishAs(cB.token, "tB", "B original"); await publishAs(cC.token, "tC", "C original");
  });
  afterAll(async () => { await api.close(); });

  it("only the owner can back up or restore", async () => {
    for (const u of [admin, cA]) { expect((await api.call(u.token, "POST", "/api/tenants/tA/backup")).status).toBe(403); expect((await api.call(u.token, "POST", "/api/tenants/tA/restore-backup", { backupId: "x", confirm: "x" })).status).toBe(403); }
    const r = await api.call(owner.token, "POST", "/api/tenants/tA/backup");
    expect(r.status).toBe(201); backupId = r.body.data.backupId;
  });
  it("restores ONLY tenant A: A returns to the backup, B and C keep their newer state, members untouched", async () => {
    // damage A (new publish + deleted asset) and move B and C forward after the backup was taken
    const dv = (await content(cA.token, "tA")).draft.version;
    await api.call(cA.token, "PUT", `${S("tA")}/draft`, { expectedVersion: dv, values: { headline: "A damaged", hero: "" } });
    expect((await api.call(cA.token, "POST", `${S("tA")}/publish`)).body.data.version).toBe(2);
    expect((await api.call(cA.token, "DELETE", `${S("tA")}/assets/${assetA}`)).status).toBe(200);
    expect(await publishAs(cB.token, "tB", "B newer")).toBe(2); await publishAs(cC.token, "tC", "C newer");
    const membersBefore = (await db.collection("members").get()).size;

    expect((await api.call(owner.token, "POST", "/api/tenants/tA/restore-backup", { backupId, confirm: "restore tA" })).body.error.code).toBe("CONFIRMATION_REQUIRED");
    expect((await api.call(owner.token, "POST", "/api/tenants/tA/restore-backup", { backupId: "../../etc", confirm: "RESTORE tA" })).status).toBe(400);
    const r = await api.call(owner.token, "POST", "/api/tenants/tA/restore-backup", { backupId, confirm: "RESTORE tA" });
    expect(r.status).toBe(200); expect(r.body.data.restoredDocs).toBeGreaterThan(3); expect(r.body.data.preRestoreBackupId).toBeTruthy();

    const a = await content(cA.token, "tA");
    expect(a.published.version).toBe(1); expect(a.published.values.headline).toBe("A original");
    expect((await api.call(cA.token, "GET", `${S("tA")}/versions`)).body.data.map((v: any) => v.version)).toEqual([1]); // the damaged v2 is gone
    expect((await api.call(cA.token, "GET", `${S("tA")}/assets/${assetA}`)).body.data.status).toBe("clean"); // asset un-deleted
    expect(store.has("published", `tA/main/v1/${assetA}.webp`)).toBe(true);
    expect((await content(cB.token, "tB")).published.values.headline).toBe("B newer"); expect((await content(cB.token, "tB")).published.version).toBe(2);
    expect((await content(cC.token, "tC")).published.values.headline).toBe("C newer");
    expect((await db.collection("members").get()).size).toBe(membersBefore);
  });
  it("the restore is itself undoable via the automatic pre-restore backup", async () => {
    const r = await api.call(owner.token, "POST", "/api/tenants/tA/restore-backup", { backupId, confirm: "RESTORE tA" });
    const pre = r.body.data.preRestoreBackupId as string;
    expect((await api.call(owner.token, "POST", "/api/tenants/tA/restore-backup", { backupId: pre, confirm: "RESTORE tA" })).status).toBe(200);
  });
  it("a tenant whose data is gone completely can be restored by the owner (disaster case); others still get 404 for a missing tenant", async () => {
    await db.recursiveDelete(db.doc("tenants/tA")); expect((await db.doc("tenants/tA").get()).exists).toBe(false);
    expect((await api.call(cA.token, "GET", `${S("tA")}/content`)).status).toBe(404);
    expect((await api.call(owner.token, "POST", "/api/tenants/tA/restore-backup", { backupId, confirm: "restore tA" })).body.error.code).toBe("CONFIRMATION_REQUIRED");
    const r = await api.call(owner.token, "POST", "/api/tenants/tA/restore-backup", { backupId, confirm: "RESTORE tA" });
    expect(r.status).toBe(200); expect(r.body.data.preRestoreBackupId).toBeNull();
    expect((await content(cA.token, "tA")).published.values.headline).toBe("A original");
  });
  it("a backup of one tenant can never be restored into another", async () => {
    const r = await api.call(owner.token, "POST", "/api/tenants/tB/restore-backup", { backupId, confirm: "RESTORE tB" });
    expect(r.status).toBe(404);
    expect((await content(cB.token, "tB")).published.values.headline).toBe("B newer");
  });
});
