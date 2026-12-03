import { createHash, randomUUID } from "node:crypto";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { DocumentReference } from "firebase-admin/firestore";
import { MemoryStore, failClosedScanner, testMarkerScanner, type Scanner, type Zone } from "../src/storage.js";
import { db, makeUser, resetAll, seedTenant, startServer } from "./helpers.js";

/**
 * Tenant restore, end to end on the emulators. Restored images go through QUARANTINE and the same scan step as every upload
 * (the API only ever has read access to the clean zone), and nothing destructive happens before the media is ready.
 */
const S = (t: string) => `/api/tenants/${t}/sites/main`;
const sha = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");
const png = (c: string, w = 80, h = 60) => sharp({ create: { width: w, height: h, channels: 3, background: c } }).png().toBuffer();
const infectedScanner: Scanner = { async scan() { return { verdict: "infected", signature: "TEST" }; } };
type Api = Awaited<ReturnType<typeof startServer>>;

/** hash of a whole Firestore subtree; `outBytes` of assets is ignored on purpose (re-encoded images have another size) */
async function tree(ref: DocumentReference): Promise<string> {
  const snap = await ref.get(), parts: string[] = [];
  const data = snap.exists ? { ...snap.data() } : null; if (data && "outBytes" in data && ref.parent.id === "assets") delete data.outBytes;
  parts.push(`${ref.path}=${data ? JSON.stringify(Object.entries(data).sort(([a], [b]) => a.localeCompare(b))) : "<none>"}`);
  for (const col of (await ref.listCollections()).sort((a, b) => a.id.localeCompare(b.id))) for (const d of (await col.listDocuments()).sort((a, b) => a.id.localeCompare(b.id))) parts.push(await tree(d));
  return sha(parts.join("\n"));
}
const snapshot = (store: MemoryStore, zones: readonly Zone[]) => Object.fromEntries(zones.map(z => [z, store.paths(z).sort()]));

describe("tenant restore: images come back through quarantine and the scanner", () => {
  let store: MemoryStore, api: Api, owner: { token: string }, client: { token: string };
  let asset = "", published = { json: "", latest: "" };
  const mk = (scanner: Scanner) => startServer({ store, scanner });
  const backup = async () => (await api.call(owner.token, "POST", "/api/tenants/tX/backup")).body.data.backupId as string;
  const restore = (backupId: string, a: Api = api) => a.call(owner.token, "POST", "/api/tenants/tX/restore-backup", { backupId, confirm: "RESTORE tX" });

  beforeAll(async () => {
    await resetAll(); await seedTenant("tX");
    owner = await makeUser("o", { role: "owner", tenantIds: [] }); client = await makeUser("c", { role: "client", tenantIds: ["tX"] });
    store = new MemoryStore(); api = await mk(testMarkerScanner);
    const init = await api.call(client.token, "POST", `${S("tX")}/assets`, { size: 1000 }); asset = init.body.data.assetId;
    await api.raw(client.token, "PUT", `${S("tX")}/assets/${asset}/blob`, await png("#2255aa"));
    expect((await api.call(client.token, "POST", `${S("tX")}/assets/${asset}/finalize`)).body.data.status).toBe("clean");
    await api.call(client.token, "PUT", `${S("tX")}/draft`, { expectedVersion: 0, values: { headline: "original", hero: asset } });
    expect((await api.call(client.token, "POST", `${S("tX")}/publish`)).body.data.version).toBe(1);
    published = { json: (await store.get("published", "tX/main/v1.json"))!.toString(), latest: (await store.get("published", "tX/main/latest.json"))!.toString() };
  });
  afterAll(async () => { await api.close(); });

  it("a tenant that is gone completely (Firestore AND every object) is rebuilt: documents identical, images valid and served, quarantine left empty", async () => {
    const id = await backup(), treeBefore = await tree(db.doc("tenants/tX")), orig = await sharp((await store.get("clean", `tX/${asset}.webp`))!).metadata();
    await db.recursiveDelete(db.doc("tenants/tX"));
    for (const z of ["clean", "published", "quarantine"] as const) for (const p of store.paths(z)) await store.delete(z, p);
    expect((await api.call(client.token, "GET", `${S("tX")}/content`)).status).toBe(404);

    const r = await restore(id); expect(r.status).toBe(200);
    expect(r.body.data).toMatchObject({ mediaReprocessed: 1, mediaAlreadyPresent: 0, publishedImagesWritten: 1, preRestoreBackupId: null }); expect(r.body.data.restoredDocs).toBeGreaterThan(5);
    expect(await tree(db.doc("tenants/tX"))).toBe(treeBefore); // every document matches the backup
    // the clean copy was written by the scan step (re-encoded): a valid WebP of the same size, not necessarily the same bytes
    const clean = (await store.get("clean", `tX/${asset}.webp`))!, meta = await sharp(clean).metadata();
    expect(meta.format).toBe("webp"); expect([meta.width, meta.height]).toEqual([orig.width, orig.height]);
    expect(store.paths("quarantine")).toEqual([]); // the staged upload was consumed by the processor
    // published images are copies of the clean copy; the small data files are byte-identical to the originals
    expect((await store.get("published", `tX/main/v1/${asset}.webp`))!.equals(clean)).toBe(true);
    expect((await store.get("published", "tX/main/v1.json"))!.toString()).toBe(published.json); expect((await store.get("published", "tX/main/latest.json"))!.toString()).toBe(published.latest);
    const c = (await api.call(client.token, "GET", `${S("tX")}/content`)).body.data; expect(c.published.version).toBe(1); expect(c.published.values.headline).toBe("original");
    expect((await api.call(client.token, "GET", `${S("tX")}/assets/${asset}/file`)).status).toBe(200);
  });

  it("restoring over an existing tenant never overwrites media that is already there (clean objects are create-only)", async () => {
    const id = await backup(), cleanBefore = (await store.get("clean", `tX/${asset}.webp`))!;
    await db.doc("tenants/tX/sites/main").update({ marker: "changed after the backup" });
    const r = await restore(id); expect(r.status).toBe(200);
    expect(r.body.data).toMatchObject({ mediaReprocessed: 0, mediaAlreadyPresent: 1 }); expect(r.body.data.preRestoreBackupId).toBeTruthy();
    expect((await store.get("clean", `tX/${asset}.webp`))!.equals(cleanBefore)).toBe(true);
    expect((await db.doc("tenants/tX/sites/main").get()).data()?.marker).toBeUndefined();
  });

  describe("a failure midway leaves the existing tenant exactly as it was", () => {
    const damage = async () => { // existing tenant, newer than the backup, one clean image missing so the restore HAS to process media
      await db.doc("tenants/tX/sites/main").update({ marker: "newer than the backup" }); await store.delete("clean", `tX/${asset}.webp`); await store.delete("published", `tX/main/v1/${asset}.webp`);
    };
    it.each([
      ["the scanner is down (cannot give a verdict)", failClosedScanner, 502, "RESTORE_MEDIA_UNAVAILABLE"],
      ["the scanner rejects a backed-up image", infectedScanner, 409, "RESTORE_MEDIA_REJECTED"],
    ] as const)("%s", async (_n, scanner, status, code) => {
      const id = await backup(); await damage();
      const treeBefore = await tree(db.doc("tenants/tX")), objectsBefore = snapshot(store, ["clean", "published"]);
      const bad = await mk(scanner);
      try {
        const r = await restore(id, bad);
        expect(r.status).toBe(status); expect(r.body.error.code).toBe(code);
        expect(await tree(db.doc("tenants/tX"))).toBe(treeBefore); // Firestore untouched: still the newer state
        expect((await db.doc("tenants/tX/sites/main").get()).data()?.marker).toBe("newer than the backup");
        expect(snapshot(store, ["clean", "published"])).toEqual(objectsBefore); // nothing reached clean or published
        expect(store.paths("backup").some(p => p.startsWith("tX/"))).toBe(true); // the pre-restore backup exists
      } finally { await bad.close(); }
      // the retry with a working scanner succeeds and brings everything back
      const ok = await restore(id); expect(ok.status).toBe(200); expect(ok.body.data.mediaReprocessed).toBe(1);
      expect((await api.call(client.token, "GET", `${S("tX")}/assets/${asset}/file`)).status).toBe(200);
      expect((await db.doc("tenants/tX/sites/main").get()).data()?.marker).toBeUndefined();
    });
  });

  it("a backup with an unexpected object name or a non-image published object is refused before ANY change", async () => {
    const id = await backup(), file = JSON.parse((await store.get("backup", `tX/${id}.json`))!.toString());
    const tamper = async (mutate: (f: any) => void) => {
      const f = JSON.parse(JSON.stringify(file)); f.id = randomUUID(); mutate(f); await store.put("backup", `tX/${f.id}.json`, Buffer.from(JSON.stringify(f)), "application/json"); return f.id as string;
    };
    await db.doc("tenants/tX/sites/main").update({ marker: "keep me" });
    const treeBefore = await tree(db.doc("tenants/tX")), objectsBefore = snapshot(store, ["clean", "published", "quarantine"]);
    const cases: [string, (f: any) => void][] = [
      ["clean object that is not <uuid>.webp", f => { f.media.find((m: any) => m.zone === "clean").path = "tX/evil.exe"; }],
      ["published object of an unknown kind", f => { f.media.push({ zone: "published", path: "tX/main/run.html", b64: Buffer.from("<script>").toString("base64") }); }],
      ["published JSON that is not JSON", f => { f.media.find((m: any) => m.path.endsWith("v1.json")).b64 = Buffer.from("not json").toString("base64"); }],
      ["media outside the tenant prefix", f => { f.media[0].path = `other/${asset}.webp`; }],
      ["quarantine zone in a backup", f => { f.media.push({ zone: "quarantine", path: `tX/${asset}`, b64: "AA==" }); }],
    ];
    for (const [label, mutate] of cases) {
      const r = await restore(await tamper(mutate)); expect([409], label).toContain(r.status); expect(r.body.error.code, label).toMatch(/BACKUP_(INVALID|MISMATCH)/);
      expect(await tree(db.doc("tenants/tX")), label).toBe(treeBefore); expect(snapshot(store, ["clean", "published", "quarantine"]), label).toEqual(objectsBefore);
    }
  });
});
