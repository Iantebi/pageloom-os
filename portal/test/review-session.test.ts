import { request } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, makeUser, resetAll, seedTenant, startServer, reviewSession } from "./helpers.js";

const SITE = "https://client-site.example.test", EVIL = "https://evil.example.test";
type U = { uid: string; token: string };
let api: Awaited<ReturnType<typeof startServer>>;
let admin: U, cA: U, cB: U;
const FB = (t: string) => `/api/tenants/${t}/sites/main/feedback`;
const code = (r: { body: any }) => r.body?.error?.code;
const O = { origin: SITE };
const item = { type: "replace", locator: { page: "/", elementId: "hero-title", fingerprint: "body|h1|0|x", tag: "h1" }, comment: "change this" };
// fetch() forbids setting Origin, so requests go through node:http, which sends exactly what a browser would.
const h = (path: string, method: string, headers: Record<string, string>, body?: unknown) => new Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: any }>((resolve, reject) => {
  const u = new URL(api.base + path), payload = body === undefined ? undefined : JSON.stringify(body);
  const req = request({ host: u.hostname, port: u.port, path: u.pathname, method, headers: { ...headers, ...(payload ? { "content-type": "application/json" } : {}) } }, res => {
    let d = ""; res.on("data", c => { d += c; }); res.on("end", () => { let b: any = null; try { b = JSON.parse(d); } catch { /* not json */ } resolve({ status: res.statusCode ?? 0, headers: res.headers, body: b }); });
  });
  req.on("error", reject); if (payload) req.write(payload); req.end();
});
let rt: string; // review token of client A
const session = (user: { token: string }, t = "tA", origin = SITE) => reviewSession(api, user.token, FB(t), origin);

beforeAll(async () => {
  await resetAll();
  await seedTenant("tA"); await seedTenant("tB");
  await db.doc("tenants/tA/sites/main").set({ allowedOrigins: [SITE] }, { merge: true });
  admin = await makeUser("admin", { role: "admin", tenantIds: ["tA", "tB"] });
  cA = await makeUser("clientA", { role: "client", tenantIds: ["tA"] });
  cB = await makeUser("clientB", { role: "client", tenantIds: ["tB"] });
  api = await startServer();
  expect((await api.call(admin.token, "POST", `${FB("tA")}/rounds`, { siteVersion: "v1" })).status).toBe(201);
  expect((await api.call(admin.token, "POST", `${FB("tB")}/rounds`, { siteVersion: "v1" })).status).toBe(201);
});
afterAll(async () => { await api.close(); });

describe("minting", () => {
  it("only the signed-in client mints, only for a registered site origin", async () => {
    expect(code(await api.call(admin.token, "POST", `${FB("tA")}/review-session`, O))).toBe("FORBIDDEN");
    expect(code(await api.call(cA.token, "POST", `${FB("tA")}/review-session`, { origin: EVIL }))).toBe("ORIGIN_NOT_ALLOWED");
    expect((await api.call(cA.token, "POST", `${FB("tA")}/review-session`, { origin: SITE, extra: 1 })).status).toBe(400);
    expect((await api.call(cB.token, "POST", `${FB("tA")}/review-session`, O)).status).toBe(404); // foreign tenant
    const r = await api.call(cA.token, "POST", `${FB("tA")}/review-session`, O);
    expect(r.status).toBe(201); expect(r.body.data.code).toMatch(/^plx_tA\.main\.[A-Za-z0-9_-]{40,}$/); expect(r.body.data.token).toBeUndefined();
    rt = (await session(cA)).token; expect(rt).toMatch(/^plr_tA\.main\.[A-Za-z0-9_-]{40,}$/);
  });
  it("the token itself is never stored, only its hash", async () => {
    const docs = (await db.collection("reviewSessions").get()).docs;
    expect(docs.length).toBeGreaterThan(0);
    for (const d of docs) { expect(rt.includes(d.id)).toBe(false); expect(JSON.stringify(d.data()).includes(rt)).toBe(false); }
  });
});

describe("the one-time code", () => {
  const mint = async () => (await api.call(cA.token, "POST", `${FB("tA")}/review-session`, O)).body.data.code as string;
  const swap = (code: string, origin: string | null = SITE, base = FB("tA")) => api.call(null, "POST", `${base}/review-exchange`, { code }, origin ? { origin } : {});
  it("is exchanged once, only from the site it was made for, and is never a token itself", async () => {
    const code = await mint();
    expect((await api.call(code, "GET", FB("tA"), undefined, { origin: SITE })).status).toBe(401);
    expect((await swap(code, EVIL)).status).toBe(401); expect((await swap(code, null)).status).toBe(401);
    expect((await swap(code, SITE, FB("tB"))).status).toBe(401);
    const first = await swap(code); expect(first.status).toBe(201); expect(first.body.data.token).toMatch(/^plr_tA\.main\./); // the refusals above did not use it up
    expect((await swap(code)).status).toBe(401);
  });
  it("gives one session even when two requests arrive together", async () => {
    const code = await mint(), both = await Promise.all([swap(code), swap(code)]);
    expect(both.map(r => r.status).sort()).toEqual([201, 401]);
  });
  it("expires unused, and dies if the member is disabled before the exchange", async () => {
    const old = await mint();
    for (const d of (await db.collection("reviewCodes").get()).docs) await d.ref.update({ expiresAt: new Date(Date.now() - 1000).toISOString() });
    expect((await swap(old)).status).toBe(401);
    const code = await mint();
    await db.doc(`members/${cA.uid}`).update({ disabled: true });
    expect((await swap(code)).status).toBe(401);
    await db.doc(`members/${cA.uid}`).update({ disabled: false });
  });
  it("sign-out ends every session and unused code of that user, and nobody else's", async () => {
    await db.doc("tenants/tB/sites/main").set({ allowedOrigins: [SITE] }, { merge: true });
    const mine = (await session(cA)).token, pending = await mint(), theirs = (await session(cB, "tB")).token;
    const use = (token: string, t: string) => api.call(token, "GET", FB(t), undefined, { origin: SITE });
    expect((await api.call(mine, "POST", "/api/review-sessions/revoke", undefined, { origin: SITE })).status).toBe(401); // a review token cannot reach it
    expect((await api.call(cA.token, "POST", "/api/review-sessions/revoke")).status).toBe(200);
    expect((await use(mine, "tA")).status).toBe(401);
    expect((await swap(pending)).status).toBe(401);
    expect((await use(theirs, "tB")).status).toBe(200);
    await db.doc("tenants/tB/sites/main").set({ allowedOrigins: [] }, { merge: true }); // later tests expect tB to have no site
    rt = (await session(cA)).token; // the tests below start from a fresh session
  });
});

describe("what a review token can do", () => {
  const as = async (path: string, method = "GET", body?: unknown, origin: string | null = SITE, token = rt) => { const r = await h(path, method, { authorization: `Bearer ${token}`, ...(origin ? { origin } : {}) }, body); return { status: r.status, body: r.body }; };
  it("works on its own site's feedback routes from its own origin: write, autosave, submit, then the lock", async () => {
    expect((await as(FB("tA"))).status).toBe(200);
    const mk = await as(`${FB("tA")}/rounds/1/items`, "POST", item);
    expect(mk.status).toBe(201);
    expect((await as(`${FB("tA")}/rounds/1/items/${mk.body.data.id}`, "PUT", { ...item, comment: "v2", expectedRevision: 1 })).status).toBe(200);
  });
  it("is refused from any other origin, or with no origin at all (a stolen token is useless in another browser origin)", async () => {
    expect((await as(FB("tA"), "GET", undefined, EVIL)).status).toBe(401);
    expect((await as(FB("tA"), "GET", undefined, null)).status).toBe(401);
  });
  it("cannot reach approval, minting, other tenants, content, enquiries or the account route", async () => {
    expect((await as(`${FB("tA")}/approval`, "POST", { confirm: true, statementVersion: "2" })).status).toBe(401);
    expect((await as(`${FB("tA")}/review-session`, "POST", O)).status).toBe(401);
    for (const p of [FB("tB"), "/api/tenants/tA/sites/main/content", "/api/tenants/tA/sites/main/enquiries", "/api/tenants/tA/audit", "/api/me", "/api/tenants/tA/sites/other/feedback", `/api/tenants/tA/sites/main/feedbackx`]) {
      expect((await as(p)).status).toBe(401);
    }
  });
  it("cannot slip past the scope with another spelling of a forbidden address", async () => {
    for (const p of ["/approval/", "/Approval", "/APPROVAL", "/publish-authorization/", "/Publish-Authorization", "/Review-Session", "/review-session/", "/approvers", "/export", "/rounds/1/complete"])
      expect((await as(FB("tA") + p, "POST", { confirm: true, statementVersion: "2" })).status, p).toBe(401);
  });
  it("creating the same new note twice (lost answer, reconnect) gives one note", async () => {
    const body = { ...item, clientId: "11111111-2222-4333-8444-555555555555" };
    const a = await as(`${FB("tA")}/rounds/1/items`, "POST", body), b = await as(`${FB("tA")}/rounds/1/items`, "POST", { ...body, comment: "typed more" });
    expect([a.status, b.status]).toEqual([201, 201]); expect(b.body.data.id).toBe(a.body.data.id); expect(b.body.data.comment).toBe(item.comment);
    const list = await as(`${FB("tA")}/rounds/1/items`);
    expect(list.body.data.items.filter((x: any) => x.id === body.clientId)).toHaveLength(1);
    expect(list.body.data.round.itemCount).toBe(list.body.data.items.length);
    expect((await as(`${FB("tA")}/rounds/1/items`, "POST", { ...item, clientId: "../../x" })).status).toBe(400);
  });
  it("removing the site address shuts live sessions and unused codes; a sign-out mark shuts them even if deleting missed one", async () => {
    const live = (await session(cA)).token, pending = (await api.call(cA.token, "POST", `${FB("tA")}/review-session`, O)).body.data.code;
    const exchange = (c: string) => api.call(null, "POST", `${FB("tA")}/review-exchange`, { code: c }, { origin: SITE });
    await db.doc("tenants/tA/sites/main").set({ allowedOrigins: [] }, { merge: true });
    expect((await as(FB("tA"), "GET", undefined, SITE, live)).status).toBe(401);
    expect((await exchange(pending)).status).toBe(401);
    await db.doc("tenants/tA/sites/main").set({ allowedOrigins: [SITE] }, { merge: true });
    const late = (await api.call(cA.token, "POST", `${FB("tA")}/review-session`, O)).body.data.code;
    await db.doc(`reviewRevocations/${cA.uid}`).set({ at: new Date(Date.now() + 1000).toISOString() });
    expect((await as(FB("tA"), "GET", undefined, SITE, live)).status).toBe(401);
    expect((await exchange(late)).status).toBe(401);
    await db.doc(`reviewRevocations/${cA.uid}`).delete();
  });
  it("a deleted note is not recreated by a late retry of its creation", async () => {
    const body = { ...item, clientId: "99999999-2222-4333-8444-555555555555" };
    expect((await as(`${FB("tA")}/rounds/1/items`, "POST", body)).body.data.replayed).toBeUndefined();
    expect((await as(`${FB("tA")}/rounds/1/items`, "POST", body)).body.data.replayed).toBe(true);
    expect((await as(`${FB("tA")}/rounds/1/items/${body.clientId}`, "DELETE")).status).toBe(200);
    expect(code(await as(`${FB("tA")}/rounds/1/items`, "POST", body))).toBe("ITEM_DELETED");
  });
  it("expired codes and sessions are swept when the same user asks for a new link, and everything carries a TTL time", async () => {
    const past = new Date(Date.now() - 1000).toISOString();
    await db.doc("reviewSessions/old-mine").set({ uid: cA.uid, expiresAt: past });
    await db.doc("reviewCodes/old-mine").set({ uid: cA.uid, expiresAt: past });
    await db.doc("reviewSessions/old-other").set({ uid: cB.uid, expiresAt: past });
    const t = (await session(cA)).token;
    expect((await db.doc("reviewSessions/old-mine").get()).exists).toBe(false);
    expect((await db.doc("reviewCodes/old-mine").get()).exists).toBe(false);
    expect((await db.doc("reviewSessions/old-other").get()).exists).toBe(true);
    for (const d of (await db.collection("reviewSessions").where("uid", "==", cA.uid).get()).docs) expect(d.data().ttlAt.toDate().getTime()).toBeGreaterThan(Date.parse(d.data().expiresAt));
    expect((await as(FB("tA"), "GET", undefined, SITE, t)).status).toBe(200);
  });
  it("is not a Firebase token and garbage prefixed tokens fail", async () => {
    expect((await as(FB("tA"), "GET", undefined, SITE, "plr_" + "A".repeat(43))).status).toBe(401);
    expect((await as(FB("tA"), "GET", undefined, SITE, "plr_")).status).toBe(401);
  });
  it("expires", async () => {
    const fresh = (await session(cA)).token;
    expect((await as(FB("tA"), "GET", undefined, SITE, fresh)).status).toBe(200);
    for (const d of (await db.collection("reviewSessions").get()).docs) await d.ref.update({ expiresAt: new Date(Date.now() - 1000).toISOString() });
    expect((await as(FB("tA"), "GET", undefined, SITE, fresh)).status).toBe(401);
    expect((await as(FB("tA"))).status).toBe(401); // the first one too
  });
  it("dies at once when the member is disabled or loses the tenant", async () => {
    const t = (await session(cA)).token;
    expect((await as(FB("tA"), "GET", undefined, SITE, t)).status).toBe(200);
    await db.doc(`members/${cA.uid}`).update({ disabled: true });
    expect([401, 403]).toContain((await as(FB("tA"), "GET", undefined, SITE, t)).status);
    await db.doc(`members/${cA.uid}`).update({ disabled: false, tenantIds: [] });
    expect((await as(FB("tA"), "GET", undefined, SITE, t)).status).toBe(401);
    await db.doc(`members/${cA.uid}`).update({ tenantIds: ["tA"] });
  });
  it("submitting with the token locks the round exactly as with a normal sign-in", async () => {
    const t = (await session(cA)).token;
    expect((await as(`${FB("tA")}/rounds/1/submit`, "POST", undefined, SITE, t)).status).toBe(201);
    expect(code(await as(`${FB("tA")}/rounds/1/items`, "POST", item, SITE, t))).toBe("ROUND_LOCKED");
  });
});

describe("CORS on the feedback routes", () => {
  const pre = (origin: string, path = FB("tA")) => h(path + "/rounds/1/items", "OPTIONS", { origin, "access-control-request-method": "POST", "access-control-request-headers": "authorization,content-type" });
  it("allows only the site's registered origin, with only the needed methods/headers", async () => {
    const ok = await pre(SITE);
    expect(ok.status).toBe(204); expect(ok.headers["access-control-allow-origin"]).toBe(SITE);
    expect(ok.headers["access-control-allow-headers"]).toBe("Authorization,Content-Type");
    expect(ok.headers["access-control-allow-credentials"]).toBeUndefined();
    expect((await pre(EVIL)).headers["access-control-allow-origin"]).toBeUndefined();
    expect((await pre(SITE, FB("tB"))).headers["access-control-allow-origin"]).toBeUndefined(); // tenant B registered no origin
  });
  it("covers the one-time code exchange for a copy that is not behind the gate", async () => {
    const x = (origin: string) => h(FB("tA") + "/review-exchange", "OPTIONS", { origin, "access-control-request-method": "POST", "access-control-request-headers": "content-type" });
    expect((await x(SITE)).headers["access-control-allow-origin"]).toBe(SITE);
    expect((await x(EVIL)).headers["access-control-allow-origin"]).toBeUndefined();
  });
  it("actual responses carry the header only for the registered origin", async () => {
    const r = await h(FB("tA"), "GET", { origin: SITE, authorization: `Bearer ${cA.token}` });
    expect(r.headers["access-control-allow-origin"]).toBe(SITE);
    const e = await h(FB("tA"), "GET", { origin: EVIL, authorization: `Bearer ${cA.token}` });
    expect(e.headers["access-control-allow-origin"]).toBeUndefined();
  });
});

describe("the overlay files", () => {
  it("are public, secret-free scripts that other origins may load", async () => {
    for (const f of ["loader.js", "overlay.js"]) {
      const r = await fetch(`${api.base}/feedback/${f}`);
      expect(r.status).toBe(200); expect(r.headers.get("cross-origin-resource-policy")).toBe("cross-origin");
      expect(r.headers.get("content-type")).toContain("javascript");
    }
  });
  it("start with element selection armed and never swallow a click silently (regression: nothing happened after opening feedback mode)", async () => {
    const src = await (await fetch(`${api.base}/feedback/overlay.js`)).text();
    expect(src).toMatch(/var dead = false, on = true,/); // arrived from the Portal link: the first click on the site must already select
    expect(src).toMatch(/flash = L\.pickNone/); // a click on something unselectable says so
    expect(src).toMatch(/CONTAINER\.test\(t\.tagName\)/); // generic div/span sites: the clicked leaf wins over a coarse section
  });
  it("confirm sending inside the page, not with the browser's own dialog (Hebrew and English, keyboard safe)", async () => {
    const src = await (await fetch(`${api.base}/feedback/overlay.js`)).text();
    expect(src).not.toMatch(/window\.confirm|\bconfirm\s*\(/); // no native browser dialog anywhere
    expect(src).toMatch(/role: "alertdialog", "aria-modal": "true"/);
    expect(src).toMatch(/e\.key === "Escape"/); // Escape cancels
    expect(src).toMatch(/confirmNoBtn\.focus\(\)/); // the safe choice has focus the moment the box appears
    for (const k of ["confirmTitle", "confirmYes", "confirmNo"]) expect(src.match(new RegExp(`${k}:`, "g"))?.length, k).toBe(2); // he + en
    expect(src).toMatch(/function doSubmit\(\)[\s\S]*"\/submit"/); // the round is sent only after the explicit choice
    expect(src.indexOf("confirming = true; confirmFocus = true; render();")).toBeLessThan(src.indexOf("function doSubmit()"));
    expect(src).not.toMatch(/base44/i);
  });
  it("write server and client text only with textContent (no innerHTML / eval anywhere)", async () => {
    const src = await (await fetch(`${api.base}/feedback/overlay.js`)).text() + await (await fetch(`${api.base}/feedback/loader.js`)).text();
    for (const bad of [/innerHTML/, /outerHTML/, /insertAdjacentHTML/, /document\.write/, /\beval\s*\(/, /new Function/, /\.cookie/]) expect(src).not.toMatch(bad);
    // persistent storage holds unsent note text only: the loader (which handles the token) never touches it, the overlay only under its notes key
    expect(await (await fetch(`${api.base}/feedback/loader.js`)).text()).not.toMatch(/localStorage/);
    const uses = (await (await fetch(`${api.base}/feedback/overlay.js`)).text()).match(/localStorage\.(?!length\b|key\b)\w+\(\w*/g) ?? []; // key() and length only find this site's own drafts
    expect(uses.length).toBeGreaterThan(0); for (const u of uses) expect(u).toMatch(/\(PKEY$/);
  });
});
