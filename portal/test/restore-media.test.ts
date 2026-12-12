import { createHash, randomUUID } from "node:crypto";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { DocumentReference } from "firebase-admin/firestore";
import { restoreTenant, SimulatedCrash } from "../src/backup.js";
import { processQuarantined } from "../src/processing.js";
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
/** MemoryStore whose writes can be made to fail on demand (to simulate a storage outage in the middle of a restore) */
class FlakyStore extends MemoryStore {
  failPut: ((zone: Zone, path: string) => boolean) | null = null;
  override async put(zone: Zone, path: string, data: Buffer, ct?: string) { if (this.failPut?.(zone, path)) throw new Error("storage write failed"); return super.put(zone, path, data, ct); }
}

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
  let store: FlakyStore, api: Api, owner: { token: string }, client: { token: string };
  let asset = "", published = { json: "", latest: "" };
  const mk = (scanner: Scanner) => startServer({ store, scanner });
  const backup = async () => (await api.call(owner.token, "POST", "/api/tenants/tX/backup")).body.data.backupId as string;
  const restore = (backupId: string, a: Api = api) => a.call(owner.token, "POST", "/api/tenants/tX/restore-backup", { backupId, confirm: "RESTORE tX" });

  beforeAll(async () => {
    await resetAll(); await seedTenant("tX");
    owner = await makeUser("o", { role: "owner", tenantIds: [] }); client = await makeUser("c", { role: "client", tenantIds: ["tX"] });
    store = new FlakyStore(); api = await mk(testMarkerScanner);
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

  describe("a write fails AFTER the scan succeeded: the client keeps a complete, consistent version and a retry finishes the restore", () => {
    const proto = Object.getPrototypeOf(db.doc("tenants/tX")) as { set: (...a: unknown[]) => Promise<unknown> };
    /** what the client sees, and whether the public pointer agrees with it */
    const view = async () => {
      const c = (await api.call(client.token, "GET", `${S("tX")}/content`)); if (c.status !== 200) return { status: c.status };
      const pub = c.body.data.published, latest = JSON.parse((await store.get("published", "tX/main/latest.json"))!.toString());
      const vJson = JSON.parse((await store.get("published", `tX/main/v${latest.version}.json`))!.toString());
      return { status: 200, version: pub.version, headline: pub.values.headline, publicVersion: latest.version, publicHeadline: vJson.values.headline, assetServed: (await api.call(client.token, "GET", `${S("tX")}/assets/${asset}/file`)).status };
    };
    /** newer state than the backup (published v2) AND one image missing, so the restore has to run the scanner first */
    const arrange = async () => {
      const id = await backup(), draft = (await api.call(client.token, "GET", `${S("tX")}/content`)).body.data.draft.version;
      await api.call(client.token, "PUT", `${S("tX")}/draft`, { expectedVersion: draft, values: { headline: "second" } });
      expect((await api.call(client.token, "POST", `${S("tX")}/publish`)).body.data.version).toBe(2);
      await store.delete("clean", `tX/${asset}.webp`); await store.delete("published", `tX/main/v1/${asset}.webp`);
      return { id, newer: await view() };
    };
    const failTenantSets = (after: number, howMany: number) => { // fails the n-th write under tenants/tX/ (other collections, e.g. audit, are not counted)
      const orig = proto.set; let n = 0;
      return vi.spyOn(proto, "set").mockImplementation(function (this: { path: string }, ...a: unknown[]) {
        if (this.path.startsWith("tenants/tX/") && ++n > after && n <= after + howMany) return Promise.reject(new Error("firestore write failed"));
        return orig.apply(this, a);
      });
    };
    const settle = async (id: string) => { // a retry finishes: the backup's state (v1) is live and consistent
      const ok = await restore(id); expect(ok.status).toBe(200);
      expect(await view()).toEqual({ status: 200, version: 1, headline: "original", publicVersion: 1, publicHeadline: "original", assetServed: 200 });
    };

    it("Firestore write fails midway: previous state is put back untouched (still v2 everywhere), retry completes", async () => {
      const { id, newer } = await arrange(); expect(newer).toMatchObject({ version: 2, headline: "second", publicVersion: 2 });
      const treeBefore = await tree(db.doc("tenants/tX")), spy = failTenantSets(3, 1); // the 4th document write fails, then the rollback works
      try { const r = await restore(id); expect(r.status).toBe(502); expect(r.body.error.code).toBe("RESTORE_WRITE_FAILED"); } finally { spy.mockRestore(); }
      expect(await tree(db.doc("tenants/tX"))).toBe(treeBefore); // every document back as it was
      expect(await view()).toMatchObject({ status: 200, version: 2, headline: "second", publicVersion: 2, publicHeadline: "second" }); // complete v2, site agrees
      await settle(id);
    });

    it("Firestore is down for the rollback too: the error names the undo point, nothing is lied about, a retry completes", async () => {
      const { id } = await arrange(), spy = failTenantSets(3, Infinity);
      let r;
      try { r = await restore(id); } finally { spy.mockRestore(); }
      expect(r.status).toBe(502); expect(r.body.error.code).toBe("RESTORE_INCOMPLETE");
      expect(store.paths("backup").filter(p => p.startsWith("tX/")).length).toBeGreaterThanOrEqual(3); // backup, undo point(s) all intact
      expect((await store.get("published", "tX/main/latest.json"))!.toString()).toContain('"version":2'); // the public pointer was never moved to a half-restored state
      await settle(id); // database is reachable again: the same restore, run again, completes
    });

    it("the public pointer (latest.json) cannot be written: the restore is rolled back, client and public site both still show complete v2, retry completes", async () => {
      const { id } = await arrange(), treeBefore = await tree(db.doc("tenants/tX")), latestBefore = (await store.get("published", "tX/main/latest.json"))!.toString();
      store.failPut = (z, p) => z === "published" && p.endsWith("/latest.json");
      try { const r = await restore(id); expect(r.status).toBe(502); expect(r.body.error.code).toBe("RESTORE_WRITE_FAILED"); } finally { store.failPut = null; }
      expect(await tree(db.doc("tenants/tX"))).toBe(treeBefore);
      expect((await store.get("published", "tX/main/latest.json"))!.toString()).toBe(latestBefore);
      expect(await view()).toMatchObject({ status: 200, version: 2, headline: "second", publicVersion: 2, publicHeadline: "second" });
      await settle(id);
    });

    describe("the process is cut off (no code runs afterwards) at every step", () => {
      const lock = () => db.doc("restoreLocks/tX");
      const cutOff = async (id: string, point: "scanned" | "deleted" | "loaded" | "pointer") => {
        await expect(restoreTenant("tX", id, store, a => processQuarantined(store, testMarkerScanner, a), { onPhase: p => { if (p === point) throw new SimulatedCrash(); } })).rejects.toBeInstanceOf(SimulatedCrash);
        expect((await lock().get()).exists).toBe(true); // what a dead process leaves behind
      };
      const publicSiteIsWhole = async () => { // whatever the pointer says, the version it names exists, parses and is complete
        const latest = JSON.parse((await store.get("published", "tX/main/latest.json"))!.toString()), v = JSON.parse((await store.get("published", `tX/main/v${latest.version}.json`))!.toString());
        expect(v.version).toBe(latest.version); expect(typeof v.values.headline).toBe("string"); return latest.version as number;
      };
      it.each(["scanned", "deleted", "loaded", "pointer"] as const)("cut off after '%s': nobody is served a half-replaced tenant; once the lease ends the first request recovers v2 in portal AND site; a retry completes", async point => {
        const { id } = await arrange(); await cutOff(id, point);
        const during = await api.call(client.token, "GET", `${S("tX")}/content`); expect(during.status).toBe(503); expect(during.body.error.code).toBe("RESTORE_IN_PROGRESS");
        expect([1, 2]).toContain(await publicSiteIsWhole());
        expect((await restore(id)).status).toBe(503); // a second restore cannot run over it while the first may still be alive
        await lock().update({ leaseUntil: 0 }); // the lease runs out
        expect(await view()).toMatchObject({ status: 200, version: 2, headline: "second", publicVersion: 2, publicHeadline: "second" }); // recovered by the first request
        expect((await lock().get()).exists).toBe(false);
        await settle(id);
        expect((await lock().get()).exists).toBe(false);
      });
      it("a retry straight after the lease ended (no client request in between) recovers first, then completes", async () => {
        const { id } = await arrange(); await cutOff(id, "deleted"); await lock().update({ leaseUntil: 0 });
        await settle(id);
      });
      it("a tenant that did not exist before and was cut off halfway is dropped on recovery, and the retry rebuilds it", async () => {
        const id = await backup();
        await db.recursiveDelete(db.doc("tenants/tX")); for (const z of ["clean", "published"] as const) for (const p of store.paths(z)) await store.delete(z, p);
        await cutOff(id, "loaded"); await lock().update({ leaseUntil: 0 });
        expect((await api.call(client.token, "GET", `${S("tX")}/content`)).status).toBe(404); // recovered to "not there", not to a half tenant
        expect((await lock().get()).exists).toBe(false);
        await settle(id);
      });
      it("two restores at the same moment: only one runs (the lock is created atomically)", async () => {
        // Deterministic: restore A is held mid-way (after its scan) while restore B tries to start; B must be refused, then A completes.
        const id = await backup(); const proc = (a: any) => processQuarantined(store, testMarkerScanner, a);
        let release!: () => void; const gate = new Promise<void>(r => { release = r; }); let held!: () => void; const reached = new Promise<void>(r => { held = r; });
        const a = restoreTenant("tX", id, store, proc, { onPhase: async p => { if (p === "scanned") { held(); await gate; } } });
        await reached;
        await expect(restoreTenant("tX", id, store, proc)).rejects.toMatchObject({ code: "RESTORE_IN_PROGRESS" });
        release(); await a;
        expect((await lock().get()).exists).toBe(false);
        expect((await restore(id)).status).toBe(200); // once A is done, the next restore runs normally
      });
    });

    it("a version file cannot be written (before Firestore is touched): nothing changes, retry completes", async () => {
      const { id } = await arrange(), treeBefore = await tree(db.doc("tenants/tX"));
      store.failPut = (z, p) => z === "published" && /\/v[0-9]+\.json$/.test(p);
      try { const r = await restore(id); expect(r.status).toBe(502); expect(r.body.error.code).toBe("RESTORE_WRITE_FAILED"); } finally { store.failPut = null; }
      expect(await tree(db.doc("tenants/tX"))).toBe(treeBefore);
      expect(await view()).toMatchObject({ status: 200, version: 2, publicVersion: 2 });
      await settle(id);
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
