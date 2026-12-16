import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { onboardClient, templateSchema } from "../src/onboard.js";
import { db, makeUser, resetAll, seedTenant, startServer } from "./helpers.js";

/** Staff onboarding (tenant from a template + invitation link), on the emulators. No mail is sent; the link is only returned. */
let api: Awaited<ReturnType<typeof startServer>>;
const BASE = "http://127.0.0.1:8787", SITE = "http://127.0.0.1:8788/template";
const input = { name: "סטודיו בדיקה", email: "Invitee@Example.test", template: "landing-basic", baseUrl: BASE, siteUrl: SITE, idempotencyKey: "onboard-key-0001" };

beforeAll(async () => { await resetAll(); await seedTenant("existing", { status: "active" }); api = await startServer(); });
afterAll(async () => { await api.close(); });

describe("template schema", () => {
  it("covers every place the template fills, and only known field types", () => {
    const html = readFileSync(new URL("../templates/landing-basic/index.html", import.meta.url), "utf8");
    const used = new Set([...html.matchAll(/data-pl(?:-label-for)?="([A-Za-z0-9]+)"/g)].map(m => m[1]));
    const schema = templateSchema("landing-basic") as Record<string, { type: string; clientEditable: boolean }>;
    for (const k of used) expect(Object.keys(schema), k).toContain(k);
    expect(schema.seoTitle!.clientEditable).toBe(false); // staff-only field stays protected
    expect(() => templateSchema("../../etc/passwd")).toThrow();
  });
});

describe("onboardClient", () => {
  let first: Awaited<ReturnType<typeof onboardClient>>;

  it("opens an active tenant with its public id and returns an invitation link (no mail, nothing else changes)", async () => {
    first = await onboardClient(input);
    expect(first.reusedTenant).toBe(false); expect(first.checks).toBeGreaterThan(0);
    expect(first.inviteLink).toMatch(new RegExp(`^${BASE}/\\?invite=[A-Za-z0-9_-]{40,}$`));
    expect(first.siteLink).toBe(`${SITE}/?site=${first.publicId}`);
    expect((await db.doc(`tenants/${first.tenantId}`).get()).data()).toMatchObject({ status: "active", name: "סטודיו בדיקה" });
    expect((await db.doc(`publicSites/${first.publicId}`).get()).data()).toMatchObject({ tenantId: first.tenantId, siteId: "main" });
    expect((await db.doc(`tenants/${first.tenantId}/sites/main`).get()).data()!.schema.headline).toMatchObject({ type: "text", required: true });
    expect((await db.doc(`tenants/${first.tenantId}/sites/main`).get()).data()!.allowedOrigins).toEqual(["http://127.0.0.1:8788"]); // only the site's own origin may post enquiries
    expect((await db.collection("auditLog").where("action", "==", "onboard.invite").get()).size).toBe(1);
  });

  it("the raw token is not stored anywhere (only its hash is the invitation id)", async () => {
    const token = new URL(first.inviteLink).searchParams.get("invite")!;
    expect((await db.doc(`invitations/${token}`).get()).exists).toBe(false);
    const all = JSON.stringify((await db.collection("invitations").get()).docs.map(d => [d.id, d.data()]));
    expect(all).not.toContain(token);
  });

  it("the invited client (verified e-mail) claims the link and then sees only their own site, which is empty and unpublished", async () => {
    const token = new URL(first.inviteLink).searchParams.get("invite")!;
    const u = await makeUser("invitee", null); // verified account for invitee@example.test, no membership yet
    const claim = await api.call(u.token, "POST", "/api/invitations/claim", { token });
    expect(claim.status).toBe(200); expect(claim.body.data.tenantId).toBe(first.tenantId);
    // A new client starts in review-only mode: content management is refused until the owner switches the tenant to live.
    expect((await db.doc(`tenants/${first.tenantId}`).get()).data()?.phase).toBe("prelaunch");
    expect((await api.call(u.token, "GET", `/api/tenants/${first.tenantId}/sites/main/content`)).body.error.code).toBe("PRELAUNCH_REVIEW_ONLY");
    await db.doc(`tenants/${first.tenantId}`).update({ phase: "live" });
    expect((await api.call(u.token, "GET", `/api/tenants/${first.tenantId}/sites/main/content`)).body.data.published).toBeNull();
    expect((await api.call(u.token, "GET", "/api/tenants/existing/sites/main/content")).status).toBe(404);
    const pub = await fetch(`${api.base}/public/${first.publicId}/latest.json`); expect(pub.status).toBe(404); // nothing published yet
  });

  it("running it again with the same key reuses the tenant, and issues a NEW link", async () => {
    const again = await onboardClient(input);
    expect(again.reusedTenant).toBe(true); expect(again.tenantId).toBe(first.tenantId); expect(again.publicId).toBe(first.publicId);
    expect(again.inviteLink).not.toBe(first.inviteLink);
    expect((await db.collection("tenants").get()).size).toBe(2);
  });

  it("refuses bad input before creating anything", async () => {
    const before = (await db.collection("tenants").get()).size;
    for (const bad of [{ ...input, email: "not-an-email" }, { ...input, name: "<b>x</b>" }, { ...input, template: "nope" }, { ...input, baseUrl: "javascript:alert(1)" }, { ...input, idempotencyKey: "short" }, { ...input, actor: "a b" }])
      await expect(onboardClient(bad as any)).rejects.toThrow();
    expect((await db.collection("tenants").get()).size).toBe(before);
  });
});
