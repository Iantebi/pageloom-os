import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, makeUser, resetAll, seedTenant, startServer } from "./helpers.js";

const FB = "/api/tenants/tA/sites/main/feedback";
const item = (clientId: string) => ({ type: "replace", locator: { page: "/", elementId: "hero-title", fingerprint: "sec:hero|h1|0|hero-title", tag: "h1", textSnapshot: "Dummy headline" }, comment: "text", clientId });
let api: Awaited<ReturnType<typeof startServer>>;
let admin: { uid: string; token: string }, client: { uid: string; token: string };
const work = mkdtempSync(join(tmpdir(), "gate-pkg-"));

beforeAll(async () => {
  await resetAll(); await seedTenant("tA");
  admin = await makeUser("admin", { role: "admin", tenantIds: ["tA"] });
  client = await makeUser("clientA", { role: "client", tenantIds: ["tA"] });
  api = await startServer();
  await api.call(admin.token, "POST", `${FB}/rounds`, { siteVersion: "v1" });
});
afterAll(async () => { await api.close(); rmSync(work, { recursive: true, force: true }); });

describe("deleting a note whose create has not arrived", () => {
  it("refuses the late create, and records only a bounded number of unknown ids", async () => {
    const id = randomUUID();
    expect((await api.call(client.token, "DELETE", `${FB}/rounds/1/items/${id}`)).status).toBe(404);
    expect((await api.call(client.token, "POST", `${FB}/rounds/1/items`, item(id))).body.error.code).toBe("ITEM_DELETED");
    const round = db.doc("tenants/tA/feedback/main/rounds/1");
    await db.doc("tenants/tA/feedback/main/rounds/1").get().then(s => expect(s.exists).toBe(true));
    await round.update({ unknownDeletes: 200 });
    const extra = randomUUID();
    expect((await api.call(client.token, "DELETE", `${FB}/rounds/1/items/${id}`)).status).toBe(404); // the same id again is not counted
    expect((await api.call(client.token, "DELETE", `${FB}/rounds/1/items/${extra}`)).status).toBe(409);
    expect((await round.collection("deleted").doc(extra).get()).exists).toBe(false);
  });
});

describe("gate packaging", () => {
  const run = (name: string, files: Record<string, string>) => {
    const copy = join(work, name); mkdirSync(copy);
    for (const [f, text] of Object.entries(files)) { mkdirSync(dirname(join(copy, f)), { recursive: true }); writeFileSync(join(copy, f), text); }
    return spawnSync(process.execPath, ["scripts/package-gate.mjs", copy, join(work, name + "-out")], { encoding: "utf8" });
  };
  const identity = JSON.stringify({ tenantId: "t1", siteId: "main", sourceAppId: "0".repeat(24) });
  it("packages referenced files and refuses a leftover nothing refers to", () => {
    expect(run("ok", { "index.html": '<img src="a.png">', ".site-identity.json": identity, "a.png": "x" }).status).toBe(0);
    const bad = run("stray", { "index.html": "<p>hi</p>", ".site-identity.json": identity, "other-client.pdf": "x" });
    expect(bad.status).toBe(1); expect(bad.stderr).toContain("other-client.pdf");
    // the same file name in another folder, and leftovers that only name each other, are refused too
    const twin = run("twin", { "index.html": '<script src="assets/app.js"></script>', ".site-identity.json": identity, "assets/app.js": 'x="./logo.png"', "assets/logo.png": "x", "old/logo.png": "x", "old/a.js": '"b.js"', "old/b.js": '"a.js"' });
    const shadow = run("shadow", { "index.html": '<img src="/assets/logo.png">', ".site-identity.json": identity, "assets/logo.png": "x", "logo.png": "x" });
    expect(shadow.status).toBe(1); expect(shadow.stderr).toMatch(/refers to: logo\.png/);
    const near = run("near", { "index.html": '<script src="assets/app.js"></script>', ".site-identity.json": identity, "assets/app.js": 'x="./logo.png"', "assets/logo.png": "x", "logo.png": "x" });
    expect(near.status).toBe(1); expect(near.stderr).toMatch(/refers to: logo\.png/); // "./" means next to the naming file, not the root
    const css = run("css", { "index.html": '<link href="assets/style.css">', ".site-identity.json": identity, "assets/style.css": 'a{background:url("logo.png")}', "assets/logo.png": "x", "logo.png": "x" });
    expect(css.status).toBe(1); expect(css.stderr).toMatch(/refers to: logo\.png/);
    const longer = run("longer", { "index.html": '<img src="assets/photo.jpg.webp">.', ".site-identity.json": identity, "assets/photo.jpg.webp": "x", "assets/photo.jpg": "x" });
    expect(longer.status).toBe(1); expect(longer.stderr).toMatch(/refers to: assets\/photo\.jpg\./);
    const coded = run("coded", { "index.html": '<img src="assets/photo.jpg%20copy.webp">', ".site-identity.json": identity, "assets/photo.jpg%20copy.webp": "x", "assets/photo.jpg": "x" });
    expect(coded.status).toBe(1); expect(coded.stderr).toMatch(/refers to: assets\/photo\.jpg\./);
    expect(twin.status).toBe(1); expect(twin.stderr).toMatch(/old\/logo\.png/); expect(twin.stderr).toContain("old/a.js"); expect(twin.stderr).not.toContain("assets/");
  });
});
