import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { onboardClient, TEMPLATES, templateSchema, templateSource } from "../src/onboard.js";
import { createGate } from "../src/review-gate.js";
import { assertIdentity, assertSourceApp } from "../src/site-identity.js";
import { db, makeUser, resetAll, seedTenant, startServer } from "./helpers.js";

/** Regression tests against attaching the wrong website to a client. All IDs and templates here are synthetic. */
const RIGHT = "1".repeat(24), WRONG = "2".repeat(24);
const media = (id: string) => `const BASE = "https://media.example.test/images/public/${id}";`;
const want = { tenantId: "tA", siteId: "main", sourceAppId: RIGHT }, manifest = { ...want, pages: ["/"] };
const dirWith = (m: unknown) => { const d = mkdtempSync(join(tmpdir(), "id-")); writeFileSync(join(d, "index.html"), "x"); if (m !== null) writeFileSync(join(d, ".site-identity.json"), JSON.stringify(m)); return d; };
const gate = (dir: string, o: Partial<typeof want> = {}) => createGate({ portalOrigin: "https://p.example.test", publicOrigin: "https://s.example.test", ...want, ...o, staticDir: dir });

describe("source app check", () => {
  it("accepts a source of the declared app only", () => { expect(() => assertSourceApp(RIGHT, [media(RIGHT), `/api/apps/${RIGHT}/files`])).not.toThrow(); });
  it("refuses another app, a mix, a source with no app reference, and a missing or malformed ID", () => {
    for (const [id, texts] of [[RIGHT, [media(WRONG)]], [RIGHT, [media(RIGHT), media(WRONG)]], [RIGHT, ["same brand, no reference"]], ["", [media(RIGHT)]], ["a-name", [media(RIGHT)]]] as const) expect(() => assertSourceApp(id, [...texts])).toThrow();
  });
});

describe("the gate starts only for the client, site and app its copy was built for", () => {
  it("starts when all three agree", () => { expect(() => gate(dirWith(manifest))).not.toThrow(); });
  it("fails closed when the manifest is missing, or any identifier is missing, malformed or different", () => {
    expect(() => gate(dirWith(null))).toThrow();
    for (const k of ["tenantId", "siteId", "sourceAppId"] as const) {
      const without: Record<string, unknown> = { ...manifest }; delete without[k];
      expect(() => gate(dirWith(without)), "manifest without " + k).toThrow();
      expect(() => gate(dirWith(manifest), { [k]: "" }), "empty " + k).toThrow();
      expect(() => gate(dirWith(manifest), { [k]: k === "sourceAppId" ? WRONG : "other" }), "different " + k).toThrow();
    }
    expect(() => assertIdentity(want, { ...manifest, extra: 1 })).toThrow();
  });
});

const privateDir = mkdtempSync(join(tmpdir(), "tpl-"));
const addTemplate = (name: string, identity: unknown) => {
  mkdirSync(join(privateDir, name), { recursive: true });
  writeFileSync(join(privateDir, name, "schema.json"), JSON.stringify({ headline: { type: "text", maxLength: 80, required: true, clientEditable: true } }));
  if (identity !== null) writeFileSync(join(privateDir, name, "identity.json"), JSON.stringify(identity));
};
addTemplate("client-site", { sourceAppId: RIGHT });
addTemplate("no-identity", null);
addTemplate("generic-claim", { sourceAppId: null });

describe("a client template is private and names its source app", () => {
  it("is found only through PRIVATE_TEMPLATES_DIR", () => {
    delete process.env.PRIVATE_TEMPLATES_DIR;
    expect(() => templateSchema("client-site")).toThrow(/unknown template/);
    process.env.PRIVATE_TEMPLATES_DIR = privateDir;
    expect(templateSource("client-site")).toBe(RIGHT);
    for (const t of TEMPLATES) expect(templateSource(t)).toBeNull();
  });
  it("fails closed without a valid identity, and for a name that leaves the folder", () => {
    process.env.PRIVATE_TEMPLATES_DIR = privateDir;
    for (const t of ["no-identity", "generic-claim", "../client-site", "missing"]) expect(() => templateSource(t), t).toThrow();
  });
});

describe("onboarding and cross-client access", () => {
  const base = { name: "לקוחה לבדיקה", email: "ra-test@example.test", template: "client-site", baseUrl: "http://127.0.0.1:8787", siteUrl: "http://127.0.0.1:8790" };
  let api: Awaited<ReturnType<typeof startServer>>;
  beforeAll(async () => { process.env.PRIVATE_TEMPLATES_DIR = privateDir; await resetAll(); api = await startServer(); return async () => { delete process.env.PRIVATE_TEMPLATES_DIR; await api.close(); }; });

  it("creates nothing when the source app is missing or different, or given for a generic template", async () => {
    for (const bad of [base, { ...base, sourceAppId: WRONG }, { ...base, template: "landing-basic", sourceAppId: RIGHT }]) await expect(onboardClient(bad)).rejects.toThrow(/source app/);
    expect((await db.collection("tenants").get()).size).toBe(0); expect((await db.collection("invitations").get()).size).toBe(0);
  });
  it("records the source app on the client's site, and another client can neither read nor change anything of it", async () => {
    const r = await onboardClient({ ...base, sourceAppId: RIGHT });
    const site = `tenants/${r.tenantId}/sites/main`;
    expect((await db.doc(site).get()).data()).toMatchObject({ sourceAppId: RIGHT, allowedOrigins: ["http://127.0.0.1:8790"] });
    await seedTenant("tB"); await db.doc("tenants/tB/sites/main").set({ allowedOrigins: ["http://127.0.0.1:8790"] }, { merge: true });
    const other = await makeUser("idB", { role: "client", tenantIds: ["tB"] });
    const before = JSON.stringify((await db.doc(site).get()).data());
    const A = `/api/${site}`;
    for (const [method, path, body] of [["GET", `${A}/feedback`], ["GET", `${A}/feedback/rounds/1`], ["POST", `${A}/feedback/rounds/1/items`, {}], ["POST", `${A}/feedback/rounds/1/submit`, {}], ["POST", `${A}/feedback/review-session`, { origin: "http://127.0.0.1:8790" }], ["POST", `${A}/feedback/approval`, {}]] as const) {
      const res = await api.call(other.token, method, path, body); expect([401, 403, 404], `${method} ${path} ${res.status}`).toContain(res.status);
    }
    expect(JSON.stringify((await db.doc(site).get()).data())).toBe(before);
    expect((await db.collection("reviewSessions").where("tenantId", "==", r.tenantId).get()).size).toBe(0);
  });
});

describe("first revision round", () => {
  it("staff can open it from the dashboard: a site with no round yet gets the open button", () => {
    const ui = readFileSync(new URL("../public/feedback-ui.js", import.meta.url), "utf8");
    expect(ui).toContain("function firstRound(rows)");
    expect(ui.match(/firstRound\(rows\)/g)).toHaveLength(3); // definition, empty list, non-empty list
  });
});
