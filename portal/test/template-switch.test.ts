import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { restoreSite, switchTemplate } from "../src/template-switch.js";
import { db, resetAll, seedTenant } from "./helpers.js";

/** Moving an existing client to the correct template. All IDs and templates are synthetic. */
const APP = "1".repeat(24), OTHER = "2".repeat(24);
const dir = mkdtempSync(join(tmpdir(), "sw-"));
mkdirSync(join(dir, "client-site"));
writeFileSync(join(dir, "client-site", "schema.json"), JSON.stringify({ heroLine: { type: "text", maxLength: 80, required: true, clientEditable: true } }));
writeFileSync(join(dir, "client-site", "identity.json"), JSON.stringify({ sourceAppId: APP }));
process.env.PRIVATE_TEMPLATES_DIR = dir;
afterAll(() => { delete process.env.PRIVATE_TEMPLATES_DIR; });

const input = { tenantId: "tA", siteId: "main", template: "client-site", sourceAppId: APP };
const site = async () => (await db.doc("tenants/tA/sites/main").get()).data()!;
const snapshot = async () => JSON.stringify(await site());

describe("template switch", () => {
  beforeEach(async () => { await resetAll(); await seedTenant("tA"); await db.doc("tenants/tA/sites/main").set({ allowedOrigins: ["https://old.example.test"], publicId: "p1" }, { merge: true }); });

  it("is a dry run unless asked, and changes nothing", async () => {
    const before = await snapshot(), r = await switchTemplate(input);
    expect(r.applied).toBe(false); expect(r.plan.addedFields).toEqual(["heroLine"]); expect(await snapshot()).toBe(before);
  });
  it("applies with a backup, puts the review address first, and can be undone exactly", async () => {
    const before = await site();
    const r = await switchTemplate({ ...input, apply: true, backupDir: join(dir, "backups"), reviewOrigin: "https://review.example.test" });
    if (!r.applied) throw new Error("not applied");
    expect(await site()).toMatchObject({ sourceAppId: APP, publicId: "p1", allowedOrigins: ["https://review.example.test", "https://old.example.test"] });
    expect(Object.keys((await site()).schema)).toEqual(["heroLine"]);
    await restoreSite(r.backupFile);
    expect(await site()).toEqual(before);
  });
  it("refuses a wrong or missing source app, another app on record, a bad address, a missing site, and applying without a backup folder", async () => {
    const before = await snapshot();
    for (const bad of [{ ...input, sourceAppId: OTHER }, { ...input, sourceAppId: undefined }, { ...input, siteId: "none" }, { ...input, tenantId: "" }, { ...input, reviewOrigin: "http://review.example.test" }, { ...input, reviewOrigin: "https://review.example.test/path" }])
      await expect(switchTemplate(bad)).rejects.toThrow();
    await expect(switchTemplate({ ...input, apply: true })).rejects.toThrow(/backup/);
    expect(await snapshot()).toBe(before);
    await db.doc("tenants/tA/sites/main").set({ sourceAppId: OTHER }, { merge: true });
    await expect(switchTemplate(input)).rejects.toThrow(/another app/);
  });
  it("does not restore over a record that changed after the switch", async () => {
    const r = await switchTemplate({ ...input, apply: true, backupDir: join(dir, "backups2") });
    if (!r.applied) throw new Error("not applied");
    await db.doc("tenants/tA/sites/main").set({ allowedOrigins: ["https://newer.example.test"] }, { merge: true });
    const before = await snapshot();
    await expect(restoreSite(r.backupFile)).rejects.toThrow(/changed/);
    expect(await snapshot()).toBe(before);
  });
  it("never orphans content", async () => {
    const content = db.collection("tenants/tA/sites/main/content");
    await content.doc("draft").set({ version: 1, values: { title: "typed" } });
    await expect(switchTemplate(input)).rejects.toThrow(/draft/);
    await content.doc("draft").set({ version: 2, values: {} });
    await content.doc("current").set({ version: 1, values: {} });
    await expect(switchTemplate(input)).rejects.toThrow(/published/);
  });
});
