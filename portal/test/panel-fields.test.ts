import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { makeUser, resetAll, startServer } from "./helpers.js";

const pub = (f: string) => readFileSync(new URL(`../public/${f}`, import.meta.url), "utf8");
type Api = Awaited<ReturnType<typeof startServer>>;

describe("client panel, phase 1: clear names, short help and page areas come from the site's schema", () => {
  let api: Api, owner: { token: string }, client: { token: string };
  const base = { idempotencyKey: "panel-fields-0001", name: "דף דמה" };
  const field = { type: "text", maxLength: 60, required: true, clientEditable: true };
  const schema = {
    headline: { ...field, label: { he: "כותרת ראשית", en: "Main headline" }, help: { he: "הכותרת הגדולה בראש הדף.", en: "The big title." }, group: { he: "אזור פתיחה", en: "Opening area" }, previewRole: "hero-title" },
    hero: { type: "image", maxLength: 0, clientEditable: true, label: { he: "תמונה ראשית", en: "Main image" }, group: { he: "אזור פתיחה", en: "Opening area" }, previewRole: "hero-image" },
  };
  beforeAll(async () => {
    await resetAll();
    owner = await makeUser("o", { role: "owner", tenantIds: [] });
    api = await startServer();
    client = await makeUser("c", { role: "client", tenantIds: [] });
  });
  afterAll(async () => { await api.close(); });

  it("a site can carry label, help, group and previewRole; the client receives them with the content", async () => {
    const r = await api.call(owner.token, "POST", "/api/tenants", { ...base, schema });
    expect(r.status).toBe(201);
    const tid = r.body.data.tenantId as string;
    const c = await api.call(owner.token, "GET", `/api/tenants/${tid}/sites/main/content`);
    expect(c.status).toBe(200);
    expect(c.body.data.schema.headline).toMatchObject({ label: { he: "כותרת ראשית" }, help: { he: "הכותרת הגדולה בראש הדף." }, group: { he: "אזור פתיחה" }, previewRole: "hero-title" });
    expect(c.body.data.schema.hero.previewRole).toBe("hero-image");
  });

  it("older definitions without any of the new fields are still accepted", async () => {
    const r = await api.call(owner.token, "POST", "/api/tenants", { idempotencyKey: "panel-fields-0002", name: "דף ישן", schema: { headline: field } });
    expect(r.status).toBe(201);
  });

  it("markup or oversized text in help/group/previewRole is rejected (display text is plain text, set by staff only)", async () => {
    const bad = (patch: object, key: string) => api.call(owner.token, "POST", "/api/tenants", { idempotencyKey: key, name: "דף", schema: { headline: { ...field, ...patch } } });
    expect((await bad({ help: { he: "<b>x</b>", en: "x" } }, "panel-bad-0001")).status).toBe(400);
    expect((await bad({ group: { he: "x", en: "<script>" } }, "panel-bad-0002")).status).toBe(400);
    expect((await bad({ help: { he: "x".repeat(201), en: "x" } }, "panel-bad-0003")).status).toBe(400);
    expect((await bad({ previewRole: "Hero Title" }, "panel-bad-0004")).status).toBe(400);
    expect((await bad({ unknownKey: 1 }, "panel-bad-0005")).status).toBe(400);
  });

  it("a client cannot define or change any of it (the schema is staff-only; client drafts only carry values)", async () => {
    expect((await api.call(client.token, "POST", "/api/tenants", { ...base, idempotencyKey: "panel-client-001", schema })).status).toBe(403);
  });
});

describe("client panel, phase 1: the screen", () => {
  const js = pub("app.js"), i18n = pub("i18n.js");
  it("never shows a technical field id: label, then a friendly default, then a neutral word", () => {
    expect(js).toContain("const label = fieldLabel");
    const fn = /export const fieldLabel[^\n]*/.exec(i18n)![0];
    expect(fn).toContain("def?.label?.[lang]"); expect(fn).toContain("DEFAULTS[lang][id]?.[0]"); expect(fn).not.toMatch(/\?\? id\b/);
  });
  it("friendly default names exist in both languages for the usual fields", () => {
    for (const name of ["כותרת ראשית", "תמונה ראשית", "קישור לכפתור", "Main headline", "Main image", "Button link"]) expect(i18n, name).toContain(name);
  });
  it("short help sits next to the fields and the actions, and is linked to its input for screen readers", () => {
    expect(js).toContain('t("editHelp")'); expect(js).toContain('t("publishHelp")'); expect(js).toContain('t("imageHelp")');
    expect(js.split("aria-describedby").length - 1).toBeGreaterThanOrEqual(2);
    for (const k of ["editHelp", "publishHelp", "imageHelp", "groupOther"]) expect(i18n.split(`${k}:`).length - 1, k).toBe(2);
  });
  it("fields are grouped by page area, and text from the schema is shown as text (no innerHTML)", () => {
    expect(js).toContain("areaOf(def)"); expect(js).toContain("fieldset"); expect(js).toContain("legend");
    expect(js).not.toContain("innerHTML"); expect(i18n).not.toContain("innerHTML");
  });
});
