import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { uiCsp } from "../src/ui.js";
import { makeUser, resetAll, seedTenant, startServer } from "./helpers.js";

const pub = (f: string) => readFileSync(new URL(`../public/${f}`, import.meta.url), "utf8");
let api: Awaited<ReturnType<typeof startServer>>, plain: Awaited<ReturnType<typeof startServer>>;
let owner: { token: string }, admin: { token: string }, cA: { token: string }, dis: { token: string };
let base = "";

beforeAll(async () => {
  await resetAll(); await seedTenant("tA"); await seedTenant("tB"); await seedTenant("tC");
  owner = await makeUser("o", { role: "owner", tenantIds: [] });
  admin = await makeUser("ad", { role: "admin", tenantIds: ["tA", "tB"] });
  cA = await makeUser("ca", { role: "client", tenantIds: ["tA"] });
  dis = await makeUser("dis", { role: "client", tenantIds: ["tA"], disabled: true });
  api = await startServer({ devLogin: true }); plain = await startServer();
  base = api.base;
});
afterAll(async () => { await api.close(); await plain.close(); });

describe("static UI hardening", () => {
  it("serves the SPA with a strict CSP and anti-framing headers; defaults to Hebrew RTL", async () => {
    const r = await fetch(base + "/"); const html = await r.text();
    expect(r.status).toBe(200);
    const csp = r.headers.get("content-security-policy")!;
    expect(csp).toContain("script-src 'self'"); expect(csp).not.toContain("unsafe-inline"); expect(csp).not.toContain("unsafe-eval");
    expect(csp).toContain("frame-ancestors 'none'"); expect(csp).toContain("connect-src 'self'");
    expect(r.headers.get("x-frame-options")).toBe("DENY"); expect(r.headers.get("x-content-type-options")).toBe("nosniff");
    expect(html).toContain('lang="he"'); expect(html).toContain('dir="rtl"');
  });
  it("API responses keep the locked-down policy (not the UI one)", async () => {
    const r = await fetch(base + "/api/me");
    expect(r.status).toBe(401); expect(r.headers.get("content-security-policy")).toBe("default-src 'none'");
  });
  it("front-end source has no inline script/style/handlers, no third-party hosts, no HTML-injection sinks", () => {
    const html = pub("index.html"), js = pub("app.js") + pub("i18n.js"), css = pub("styles.css");
    expect(html).not.toMatch(/<script(?![^>]*\bsrc=)/i); expect(html).not.toMatch(/<style/i); expect(html).not.toMatch(/\son\w+\s*=/i); expect(html).not.toMatch(/style\s*=/i);
    expect(html + css).not.toMatch(/https?:\/\//i); expect(css).not.toMatch(/@import|url\(/i);
    for (const sink of ["innerHTML", "outerHTML", "insertAdjacentHTML", "document.write", "eval(", "new Function"]) expect(js).not.toContain(sink);
    expect(js).not.toMatch(/localStorage\.setItem\(\s*["']token/i); expect(js).not.toMatch(/sessionStorage/);
  });
  it("accessibility basics are present", () => {
    const html = pub("index.html"), css = pub("styles.css"), js = pub("app.js");
    expect(html).toContain('id="skip"'); expect(html).toContain('aria-live="polite"'); expect(html).toContain("viewport");
    expect(css).toContain(":focus-visible"); expect(css).toContain("prefers-reduced-motion"); expect(css).toContain("min-height:44px");
    expect(js).toContain('"label"'); expect(js).toContain("role"); // every field gets a <label for>
  });
  it("dev login exists only when explicitly enabled and rejects bad credentials", async () => {
    expect((await fetch(plain.base + "/dev/login", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).status).toBe(404);
    const bad = await fetch(base + "/dev/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "ca@example.test", password: "wrong" }) });
    expect(bad.status).toBe(401);
    const good = await fetch(base + "/dev/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "ca@example.test", password: "Dummy-pass-123!" }) });
    expect(good.status).toBe(200); expect(typeof (await good.json()).idToken).toBe("string");
  });
});

describe("/api/me: the site picker only shows what the server-side membership allows", () => {
  it("client sees only their own tenant", async () => {
    const r = await api.call(cA.token, "GET", "/api/me");
    expect(r.body.data.role).toBe("client"); expect(r.body.data.tenants.map((t: any) => t.id)).toEqual(["tA"]);
  });
  it("admin sees assigned tenants; owner sees all", async () => {
    expect((await api.call(admin.token, "GET", "/api/me")).body.data.tenants.map((t: any) => t.id).sort()).toEqual(["tA", "tB"]);
    expect((await api.call(owner.token, "GET", "/api/me")).body.data.tenants.map((t: any) => t.id).sort()).toEqual(["tA", "tB", "tC"]);
  });
  it("disabled and unauthenticated users get nothing", async () => {
    expect((await api.call(dis.token, "GET", "/api/me")).status).toBe(403);
    expect((await api.call(null, "GET", "/api/me")).status).toBe(401);
  });
});

describe("sign-in configuration", () => {
  it("reports the sign-in mode and never opens the CSP beyond the two Firebase Auth hosts", async () => {
    expect((await (await fetch(plain.base + "/config.json")).json()).mode).toBe("none");
    expect((await (await fetch(base + "/config.json")).json()).mode).toBe("dev");
    const fbApi = await startServer({ webAuth: { apiKey: "k", authDomain: "d.example.test", projectId: "demo-pageloom-portal", emulatorHost: "127.0.0.1:9199" } });
    try {
      const cfg = await (await fetch(fbApi.base + "/config.json")).json();
      expect(cfg).toEqual({ mode: "firebase", firebase: { apiKey: "k", authDomain: "d.example.test", projectId: "demo-pageloom-portal" }, emulator: "http://127.0.0.1:9199" });
      const csp = (await fetch(fbApi.base + "/")).headers.get("content-security-policy")!;
      expect(csp).toContain("connect-src 'self' https://identitytoolkit.googleapis.com https://securetoken.googleapis.com http://127.0.0.1:9199");
      expect(csp).toContain("script-src 'self'"); expect(csp).not.toMatch(/\*|unsafe/);
      expect((await fetch(plain.base + "/")).headers.get("content-security-policy")).toContain("connect-src 'self';");
    } finally { await fbApi.close(); }
  });
  it("refuses configuration that would widen the CSP to arbitrary hosts or is incomplete", async () => {
    await expect(startServer({ webAuth: { apiKey: "k", authDomain: "d", projectId: "p", emulatorHost: "evil.example.com:9199" } })).rejects.toThrow(/loopback/);
    await expect(startServer({ webAuth: { apiKey: "", authDomain: "d", projectId: "p" } })).rejects.toThrow(/required/);
  });
  it("the SDK is bundled locally (same origin) and the page keeps tokens in memory only", () => {
    const authJs = pub("auth-client.js"), entry = readFileSync(new URL("../client/firebase-entry.js", import.meta.url), "utf8");
    expect(authJs).toContain("inMemoryPersistence"); expect(authJs).toContain('import("/vendor/firebase-auth.js")');
    expect(authJs).not.toMatch(/localStorage|sessionStorage|indexedDB/); expect(authJs + entry).not.toMatch(/https?:\/\/[a-z]/i);
    expect(readFileSync(new URL("../.gitignore", import.meta.url), "utf8")).toContain("public/vendor");
  });
});

describe("sign-in screen tells the failures apart (static checks; the behaviour is exercised in the browser run)", () => {
  const js = pub("app.js"), i18n = pub("i18n.js");
  it("every message exists in BOTH languages", () => {
    for (const k of ["loginFailed", "loginNetwork", "loginTooMany", "loginDisabled", "loginUnavailable", "portalLoadFailed"]) expect(i18n.split(`${k}:`).length - 1, k).toBe(2);
  });
  it("only the sign-in call itself can produce 'wrong email or password'; a failure after sign-in is reported separately", () => {
    expect(js).not.toMatch(/catch \{ err\.replaceChildren\(banner\("error", t\("loginFailed"\)\)\); \}/); // the old blanket catch
    expect(js).toContain("signInErrorKey"); expect(js).toContain("renderLoadFailed");
    const key = /function signInErrorKey[\s\S]*?\n\}/.exec(js)![0];
    expect(key).toContain("auth/network-request-failed"); expect(key).toContain("auth/invalid-credential"); expect(key).toContain("auth/too-many-requests"); expect(key).toContain("auth/user-disabled");
    expect(key).toMatch(/return "loginUnavailable"/); // anything unknown is NOT blamed on the user's password
    const enter = /async function enterApp[\s\S]*?\n\}/.exec(js)![0];
    expect(enter).toContain("renderLoadFailed"); expect(enter).toContain("403");
  });
});

describe("image upload from the screen: signed (direct-to-bucket) uploads in production", () => {
  const js = pub("app.js"), i18n = pub("i18n.js");
  const W = { apiKey: "k", authDomain: "d", projectId: "p" };
  it("when the server returns a signed slot the screen PUTs to it (signed headers, no auth header); the through-the-API route is only the fallback", () => {
    const field = /file\.addEventListener\("change"[\s\S]*?finally/.exec(js)![0];
    expect(field).toMatch(/if \(init\.upload\) await putSigned\(init\.upload, f\)/);
    expect(field).toContain("/blob"); // development fallback stays
    const put = /async function putSigned[\s\S]*?\n\}/.exec(js)![0];
    expect(put).toContain("slot.url"); expect(put).toContain("headers: slot.headers"); expect(put).toContain('credentials: "omit"');
    expect(put).not.toMatch(/authorization/i);
    for (const k of ["UPLOAD_NETWORK", "UPLOAD_REJECTED"]) expect(i18n.split(`${k}:`).length - 1, k).toBe(2);
  });
  it("the CSP allows Cloud Storage for connections only when signed uploads are on, and nothing else changes", () => {
    expect(uiCsp(W, true)).toContain("connect-src 'self' https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://storage.googleapis.com;");
    expect(uiCsp(W)).not.toContain("storage.googleapis.com");
    expect(uiCsp(undefined)).not.toContain("storage.googleapis.com");
    expect(uiCsp(W, true)).toContain("default-src 'none'"); expect(uiCsp(W, true)).toContain("script-src 'self'");
  });
});
