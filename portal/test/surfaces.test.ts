import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { makeUser, resetAll, seedTenant, startServer } from "./helpers.js";

// Two entrances into the same page: /owner (owners and staff) and /client (clients). The page only chooses the screen; the server decides access.
const pub = (f: string) => readFileSync(new URL(`../public/${f}`, import.meta.url), "utf8");
let api: Awaited<ReturnType<typeof startServer>>;
let owner: { token: string }, admin: { token: string }, client: { token: string };

beforeAll(async () => {
  await resetAll(); await seedTenant("tA"); await seedTenant("tB");
  owner = await makeUser("so", { role: "owner", tenantIds: [] });
  admin = await makeUser("sad", { role: "admin", tenantIds: ["tA"] });
  client = await makeUser("scl", { role: "client", tenantIds: ["tA"] });
  api = await startServer({ devLogin: true });
});
afterAll(async () => { await api.close(); });

describe("the two entrances", () => {
  it("serve the same page with the strict UI headers; the old invitation link on / keeps working", async () => {
    for (const p of ["/owner", "/owner/", "/client", "/client/", "/", "/?invite=abcdefghijklmnopqrstuvwxyz0123456789"]) {
      const r = await fetch(api.base + p), html = await r.text();
      expect(r.status, p).toBe(200); expect(html, p).toContain('id="brandName"');
      expect(html, p).toContain('src="/pageloom-mark.png"');
      expect(html, p).toContain('rel="icon" type="image/png" href="/pageloom-mark.png"');
      expect(r.headers.get("content-security-policy"), p).toContain("script-src 'self'"); expect(r.headers.get("x-frame-options")).toBe("DENY");
    }
  });
  it("serves the PageLoom mark as a PNG", async () => {
    const response = await fetch(api.base + "/pageloom-mark.png");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/png");
    expect(Buffer.from(await response.arrayBuffer()).subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
  });
  it("do not open other paths", async () => {
    for (const p of ["/owner/x", "/clientx", "/owners"]) expect((await fetch(api.base + p)).status, p).toBe(404);
  });
  it("the sign-in page is a client screen by default and an owner screen only on /owner; titles and looks differ and exist in both languages", () => {
    const js = pub("app.js"), css = pub("styles.css"), i18n = pub("i18n.js");
    expect(js).toContain('=== "/owner" ? "owner" : "client"'); expect(js).toContain("document.body.dataset.surface = surface");
    for (const k of ["brandClient", "brandOwner", "ownerSignInTitle", "clientSignInTitle", "notStaff", "useOwnerLogin", "haveAccount", "haveInvite", "firstTimeHint", "boardTitle", "attn_needs_pageloom", "attn_approved"]) expect(i18n.split(`${k}:`).length - 1, k).toBe(2);
    expect(i18n).toContain("PageLoom | סבבי תיקונים"); expect(i18n).toContain("PageLoom | ניהול");
    expect(css).toContain('body[data-surface="owner"]'); expect(css).toContain('body[data-surface="client"]');
  });
  it("an account that does not match the entrance is signed out before any admin screen is drawn, and invitations are claimed on the client entrance only", () => {
    const js = pub("app.js");
    expect(js).toMatch(/surface === "owner" && !isStaff\(\)\) \{ await A\.logout\(\)/); expect(js).toMatch(/surface === "client" && isStaff\(\)\) \{ await A\.logout\(\)/);
    expect(js).toContain('surface === "client" ? loadInvite(location.search, localStorage) : null'); // client entrance only; the helper reads ?invite= and keeps it across a refresh
    expect(js.indexOf("surface === \"owner\" && !isStaff()")).toBeLessThan(js.indexOf("renderApp(); } catch { me = null; renderLoadFailed()"));
  });
  it("an invited person sees one form at a time, with a switch to the normal sign-in (and back)", () => {
    const js = pub("app.js");
    expect(js).toContain('let authView = inviteToken ? "signup" : "signin"'); expect(js).toContain('authView === "signup") { main.append(signUpForm()); return; }');
    expect(js).toContain('authView = "signin"; renderLogin()'); expect(js).toContain('authView = "signup"; renderLogin()');
  });
});

describe("a client can never reach the admin side, whatever page they open", () => {
  it("admin and owner APIs refuse a client account; the owner list is visible to staff only", async () => {
    for (const [m, p] of [["GET", "/api/feedback/overview"], ["GET", "/api/owner/clients"], ["POST", "/api/owner/clients"]] as const) {
      const r = await api.call(client.token, m, p, m === "POST" ? { name: "x", email: "x@example.test", template: "landing-basic" } : undefined);
      expect([401, 403, 404], `${m} ${p} -> ${r.status}`).toContain(r.status); expect(r.status).not.toBe(200);
    }
    expect((await api.call(client.token, "GET", "/api/me")).body.data.role).toBe("client");
    expect((await api.call(admin.token, "GET", "/api/feedback/overview")).status).toBe(200);
    expect((await api.call(owner.token, "GET", "/api/feedback/overview")).status).toBe(200);
  });
});
