import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createGate } from "../src/review-gate.js";
import { db, makeUser, resetAll, seedTenant, startServer } from "./helpers.js";

/** Synthetic data only: a fake private site behind the gate, checked against a real Portal on the emulators. */
let api: Awaited<ReturnType<typeof startServer>>, cA: { uid: string; token: string }, cB: { uid: string; token: string };
let gate: Server, GATE: string, clock = Date.now();
const dir = mkdtempSync(join(tmpdir(), "gate-")), APP = "a".repeat(24);

beforeAll(async () => {
  writeFileSync(join(dir, "index.html"), "<h1>PRIVATE-DRAFT</h1><!--REVIEW-LOADER-->"); mkdirSync(join(dir, "media"));
  writeFileSync(join(dir, ".site-identity.json"), JSON.stringify({ tenantId: "tA", siteId: "main", sourceAppId: APP, pages: ["/", "/privacy"] })); writeFileSync(join(dir, "media", "m1.jpg"), "PRIVATE-IMAGE");
  await resetAll();
  for (const t of ["tA", "tB"]) await seedTenant(t);
  cA = await makeUser("gateA", { role: "client", tenantIds: ["tA"] }); cB = await makeUser("gateB", { role: "client", tenantIds: ["tB"] });
  api = await startServer();
  gate = createServer(); await new Promise<void>(r => gate.listen(0, "127.0.0.1", () => r()));
  GATE = `http://127.0.0.1:${(gate.address() as { port: number }).port}`;
  gate.on("request", createGate({ portalOrigin: new URL(api.base).origin, publicOrigin: GATE, tenantId: "tA", siteId: "main", sourceAppId: APP, staticDir: dir, cacheMs: 1000, attemptsPerMinute: 8, now: () => clock }));
  for (const t of ["tA", "tB"]) await db.doc(`tenants/${t}/sites/main`).update({ allowedOrigins: [GATE] });
});
afterAll(async () => { gate.close(); await api.close(); });

const get = (path: string, cookie = "", accept = "text/html") => fetch(GATE + path, { headers: { cookie, accept }, redirect: "manual" });
const enter = (code: string, origin = GATE) => fetch(`${GATE}/__gate/session`, { method: "POST", headers: { "content-type": "application/json", origin }, body: JSON.stringify({ code }) });
const mint = async (u: { token: string }, t: string) => (await api.call(u.token, "POST", `/api/tenants/${t}/sites/main/feedback/review-session`, { origin: GATE })).body.data.code as string;

describe("review gate", () => {
  let code: string, cookie: string;
  it("without a session nothing of the copy is served", async () => {
    for (const p of ["/", "/privacy", "/.site-identity.json", "/index.html", "/media/m1.jpg", "/media/", "/%2e%2e/package.json", "/.env"]) {
      const r = await get(p, "", p.includes(".jpg") ? "image/*" : "text/html"), body = await r.text();
      expect(r.status, p).toBeGreaterThanOrEqual(400); expect(body, p).not.toContain("PRIVATE");
      expect(r.headers.get("x-robots-tag")).toContain("noindex");
    }
  });
  it("a made-up code, another client's code and a foreign origin are refused", async () => {
    expect((await enter("plx_tA.main." + "x".repeat(43))).status).toBe(401);
    expect((await enter(await mint(cB, "tB"))).status).toBe(401);
    code = await mint(cA, "tA");
    const foreign = await enter(code, "https://evil.example.test"); expect(foreign.status).toBe(403); expect(foreign.headers.get("set-cookie")).toBeNull();
  });
  it("the invited client's review session opens pages and media, with the loader injected", async () => {
    const r = await enter(code); expect(r.status).toBe(200); expect((await r.json() as { token: string }).token).toMatch(/^plr_tA\.main\./);
    const set = r.headers.get("set-cookie")!; expect(set).toMatch(/HttpOnly/); expect(set).toMatch(/SameSite=Lax/); cookie = set.split(";")[0]!;
    const page = await (await get("/", cookie)).text(); expect(page).toContain("PRIVATE-DRAFT"); expect(page).toContain(`${new URL(api.base).origin}/feedback/loader.js`);
    const img = await get("/media/m1.jpg", cookie, "image/*"); expect(img.status).toBe(200); expect(img.headers.get("cache-control")).toContain("no-store");
  });
  it("the same link cannot be used a second time", async () => {
    const again = await enter(code); expect(again.status).toBe(401); expect(again.headers.get("set-cookie")).toBeNull();
  });
  it("signing out shuts the copy once the short cache has passed", async () => {
    const fresh = await enter(await mint(cA, "tA")), jar = fresh.headers.get("set-cookie")!.split(";")[0]!;
    expect((await get("/", jar)).status).toBe(200);
    expect((await api.call(cA.token, "POST", "/api/review-sessions/revoke")).status).toBe(200);
    clock += 2000;
    expect((await get("/", jar)).status).toBe(401);
    cookie = (await enter(await mint(cA, "tA"))).headers.get("set-cookie")!.split(";")[0]!;
  });
  it("disabling the member shuts the copy once the short cache has passed", async () => {
    await db.doc(`members/${cA.uid}`).update({ disabled: true });
    clock += 2000;
    const r = await get("/", cookie); expect(r.status).toBe(401); expect(await r.text()).not.toContain("PRIVATE"); expect(r.headers.get("set-cookie")).toContain("Max-Age=0");
    await db.doc(`members/${cA.uid}`).update({ disabled: false });
  });
  it("entry attempts are limited, and the gate stays shut when the Portal cannot be asked", async () => {
    let last = 0; for (let i = 0; i < 12; i++) last = (await enter("plx_tA.main." + "y".repeat(43))).status; expect(last).toBe(429);
    const down = createServer(createGate({ portalOrigin: "http://127.0.0.1:9", publicOrigin: GATE, tenantId: "tA", siteId: "main", sourceAppId: APP, staticDir: dir }));
    await new Promise<void>(r => down.listen(0, "127.0.0.1", () => r()));
    const res = await fetch(`http://127.0.0.1:${(down.address() as { port: number }).port}/`, { headers: { cookie, accept: "text/html" } });
    expect(res.status).toBe(503); const notice = await res.text(); expect(notice).not.toContain("PRIVATE"); expect(notice).toContain("unavailable right now"); down.close();
  });
  it("refuses to start on a non-https public address", () => {
    expect(() => createGate({ portalOrigin: "https://p.example.test", publicOrigin: "http://site.example.test", tenantId: "tA", siteId: "main", sourceAppId: APP, staticDir: dir })).toThrow();
  });
});
