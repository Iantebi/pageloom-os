import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { registerPublicSite } from "../src/public-site.js";
import { MemoryStore, testMarkerScanner, type Zone } from "../src/storage.js";
import { db, makeUser, resetAll, seedTenant, startServer } from "./helpers.js";

/**
 * A tenant backup must carry the link between the client and their public site, and a restore must bring it back, so that the
 * right public page shows the published version afterwards. Local emulators, dummy data only.
 */
const S = (t: string) => `/api/tenants/${t}/sites/main`;
const png = (c: string) => sharp({ create: { width: 80, height: 60, channels: 3, background: c } }).png().toBuffer();
type Api = Awaited<ReturnType<typeof startServer>>;

let store: MemoryStore, api: Api, owner: { token: string }, client: { token: string };
let pid = "", asset = "";
const pub = async (id: string, path = "latest.json") => { const r = await fetch(`${api.base}/public/${id}/${path}`); return { status: r.status, text: await r.text(), buf: Buffer.from(await r.arrayBuffer().catch(() => new ArrayBuffer(0))) }; };
const backup = async (t: string) => (await api.call(owner.token, "POST", `/api/tenants/${t}/backup`)).body.data.backupId as string;
const restore = (t: string, backupId: string) => api.call(owner.token, "POST", `/api/tenants/${t}/restore-backup`, { backupId, confirm: `RESTORE ${t}` });
const publishHeadline = async (t: string, headline: string, withImage = false) => {
  const v = (await api.call(client.token, "GET", `${S(t)}/content`)).body.data.draft.version as number;
  expect((await api.call(client.token, "PUT", `${S(t)}/draft`, { expectedVersion: v, values: withImage ? { headline, hero: asset } : { headline } })).status).toBe(200);
  return (await api.call(client.token, "POST", `${S(t)}/publish`)).body.data.version as number;
};

beforeAll(async () => {
  await resetAll(); await seedTenant("tP", { status: "active" }); await seedTenant("tQ", { status: "active" });
  pid = await registerPublicSite("tP", "main");
  owner = await makeUser("op", { role: "owner", tenantIds: [] }); client = await makeUser("cp", { role: "client", tenantIds: ["tP"] });
  store = new MemoryStore(); api = await startServer({ store, scanner: testMarkerScanner });
  const init = await api.call(client.token, "POST", `${S("tP")}/assets`, { size: 1000 }); asset = init.body.data.assetId;
  await api.raw(client.token, "PUT", `${S("tP")}/assets/${asset}/blob`, await png("#2255aa"));
  expect((await api.call(client.token, "POST", `${S("tP")}/assets/${asset}/finalize`)).body.data.status).toBe("clean");
});
afterAll(async () => { await api.close(); });

describe("public site link in backup and restore", () => {
  it("the backup contains the site's public id (and only the tenant's own data)", async () => {
    expect(await publishHeadline("tP", "גרסה ראשונה", true)).toBe(1);
    const id = await backup("tP");
    const file = JSON.parse((await store.get("backup", `tP/${id}.json`))!.toString());
    const site = file.tree.subs.sites.find((s: any) => s.id === "main");
    expect(site.data.publicId).toBe(pid);
    expect(JSON.stringify(file)).not.toContain("tQ");
  });

  it("after a total loss (documents, objects AND the public lookup) the restore brings back the same public page with the published version", async () => {
    const id = await backup("tP");
    const before = JSON.parse((await pub(pid)).text);
    expect(before.version).toBe(1); const imgPath = before.values.hero.path as string;
    // total loss
    await db.recursiveDelete(db.doc("tenants/tP")); await db.doc(`publicSites/${pid}`).delete();
    for (const z of ["clean", "published", "quarantine"] as Zone[]) for (const p of store.paths(z)) await store.delete(z, p);
    expect((await pub(pid)).status).toBe(404);

    const r = await restore("tP", id); expect(r.status).toBe(200);
    const after = await pub(pid); expect(after.status).toBe(200);
    const j = JSON.parse(after.text); expect(j.version).toBe(1); expect(j.values.headline).toBe("גרסה ראשונה"); expect(j.values.hero.path).toBe(imgPath);
    const img = await fetch(`${api.base}/public/${pid}/${imgPath}`); expect(img.status).toBe(200); expect(img.headers.get("content-type")).toBe("image/webp");
    expect((await db.doc(`publicSites/${pid}`).get()).data()).toMatchObject({ tenantId: "tP", siteId: "main" });
  });

  it("restoring an older backup over a newer publish shows the older published version on the SAME public address", async () => {
    const old = await backup("tP"); // version 1 state
    expect(await publishHeadline("tP", "גרסה שנייה")).toBe(2);
    expect(JSON.parse((await pub(pid)).text).values.headline).toBe("גרסה שנייה");
    expect((await restore("tP", old)).status).toBe(200);
    const j = JSON.parse((await pub(pid)).text);
    expect(j.version).toBe(1); expect(j.values.headline).toBe("גרסה ראשונה");
  });

  it("a backup whose public id now belongs to ANOTHER tenant is refused before anything changes", async () => {
    const id = await backup("tP"), tree = async () => JSON.stringify((await db.doc("tenants/tP/sites/main").get()).data());
    const snapshot = await tree();
    await db.doc(`publicSites/${pid}`).set({ tenantId: "tQ", siteId: "main" }); // someone else holds the address
    const r = await restore("tP", id);
    expect(r.status).toBe(409); expect(r.body.error.code).toBe("BACKUP_INVALID");
    expect(await tree()).toBe(snapshot);
    expect((await db.doc(`publicSites/${pid}`).get()).data()).toMatchObject({ tenantId: "tQ" }); // untouched
  });

  it("a malformed public id in a backup file is refused", async () => {
    await db.doc(`publicSites/${pid}`).set({ tenantId: "tP", siteId: "main" });
    const id = await backup("tP"), path = `tP/${id}.json`;
    const file = JSON.parse((await store.get("backup", path))!.toString());
    file.tree.subs.sites.find((s: any) => s.id === "main").data.publicId = "../evil";
    await store.put("backup", path, Buffer.from(JSON.stringify(file)), "application/json");
    const r = await restore("tP", id);
    expect(r.status).toBe(409); expect(r.body.error.code).toBe("BACKUP_INVALID");
  });
});
