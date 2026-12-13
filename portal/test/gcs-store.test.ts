import { Readable } from "node:stream";
import { describe, expect, it } from "vitest";
import { type GcsBucket, type GcsFile, GcsStore } from "../src/gcs-store.js";
import { ObjectTooLargeError } from "../src/storage.js";
import "./helpers.js"; // initialises the default firebase-admin app (emulator mode)

const NAMES = { quarantine: "demo-quarantine", clean: "demo-clean", published: "demo-published" };

/** In-memory bucket with a call log, so tests can assert what was (not) touched. */
class FakeBucket implements GcsBucket {
  objects = new Map<string, { data: Buffer; reportedSize?: number }>(); log: string[] = []; streamed = 0; streamDestroyed = false; failWith: { code: number } | null = null;
  constructor(readonly name: string) {}
  file(name: string): GcsFile {
    const b = this;
    return {
      async save(data) { b.log.push(`save:${name}`); b.objects.set(name, { data }); },
      async getMetadata() { b.log.push(`meta:${name}`); if (b.failWith) throw Object.assign(new Error("denied"), b.failWith); const o = b.objects.get(name); if (!o) throw Object.assign(new Error("No such object"), { code: 404 }); return [{ size: String(o.reportedSize ?? o.data.length) }]; },
      createReadStream() {
        b.log.push(`stream:${name}`); const o = b.objects.get(name); let off = 0;
        const s = new Readable({ read() { if (!o || off >= o.data.length) return this.push(null); const c = o.data.subarray(off, off + 1024); off += c.length; b.streamed += c.length; this.push(c); } });
        s.on("close", () => { b.streamDestroyed = s.destroyed; });
        return s;
      },
      async download() { b.log.push(`download:${name}`); const o = b.objects.get(name); if (!o) throw Object.assign(new Error("No such object"), { code: 404 }); return [o.data]; },
      async delete(opts) { b.log.push(`delete:${name}`); if (!b.objects.delete(name) && !opts?.ignoreNotFound) throw Object.assign(new Error("No such object"), { code: 404 }); },
    };
  }
  async getFiles(o: { prefix: string }) { this.log.push(`list:${o.prefix}`); return [[...this.objects.keys()].filter(k => k.startsWith(o.prefix)).map(name => ({ name }))] as [{ name: string }[]]; }
}
const setup = () => { const bs: Record<string, FakeBucket> = {}; const store = new GcsStore(NAMES, n => (bs[n] ??= new FakeBucket(n))); return { store, bs }; };
const K = "tenant-a/0b9a4c1e-7d2f-4a55-9b1c-3e8f6a7d5c21";

describe("GcsStore (fake bucket)", () => {
  it("requires three distinct, valid bucket names; the backup zone is not served here", async () => {
    expect(() => new GcsStore({ quarantine: "q-bucket", clean: "c-bucket" } as never)).toThrow(/published/);
    expect(() => new GcsStore({ ...NAMES, clean: "Not Valid!" })).toThrow(/clean/);
    expect(() => new GcsStore({ ...NAMES, clean: NAMES.quarantine })).toThrow(/different buckets/);
    await expect(setup().store.put("backup", "_accounts/x.json", Buffer.from("x"), "application/json")).rejects.toThrow(/not configured/);
  });
  it("the optional backup zone is its own bucket, must be distinct, and is invisible to the other zones", async () => {
    const bs: Record<string, FakeBucket> = {};
    const store = new GcsStore({ ...NAMES, backup: "demo-backup-data" }, n => (bs[n] ??= new FakeBucket(n)));
    await store.put("backup", "tenant-a/b1.json", Buffer.from("{}"), "application/json");
    expect(bs["demo-backup-data"]!.objects.has("tenant-a/b1.json")).toBe(true);
    expect(await store.get("clean", "tenant-a/b1.json")).toBeNull();
    expect((await store.get("backup", "tenant-a/b1.json"))!.toString()).toBe("{}");
    expect(() => new GcsStore({ ...NAMES, backup: NAMES.clean })).toThrow(/different buckets/);
  });
  it("round trip and zone separation: the same key in two zones is two different objects in two different buckets", async () => {
    const { store, bs } = setup();
    await store.put("quarantine", K, Buffer.from("raw"), "application/octet-stream"); await store.put("clean", `${K}.webp`, Buffer.from("clean"), "image/webp");
    expect(bs["demo-quarantine"]!.objects.has(K)).toBe(true); expect(bs["demo-clean"]!.objects.has(K)).toBe(false);
    expect((await store.get("quarantine", K))!.toString()).toBe("raw"); expect(await store.get("clean", K)).toBeNull();
    expect(await store.head("quarantine", K)).toEqual({ size: 3 }); expect(await store.head("clean", K)).toBeNull();
    await store.delete("quarantine", K); await store.delete("quarantine", K); // deleting a missing object is not an error
    expect(await store.get("quarantine", K)).toBeNull();
  });
  it("unsafe keys and prefixes are refused before ANY object operation", async () => {
    const { store, bs } = setup();
    for (const bad of ["../other/x", "a/../b", "/abs/key", "a//b", "a\\b", "single", ""]) {
      await expect(store.put("clean", bad, Buffer.from("x"), "x/y")).rejects.toThrow("unsafe object key");
      await expect(store.get("clean", bad)).rejects.toThrow("unsafe object key");
      await expect(store.head("clean", bad)).rejects.toThrow("unsafe object key");
      await expect(store.delete("clean", bad)).rejects.toThrow("unsafe object key");
    }
    for (const bad of ["tenant-a", "", "../", "a b/"]) await expect(store.list("clean", bad)).rejects.toThrow("unsafe object prefix");
    expect(Object.values(bs).flatMap(b => b.log)).toEqual([]);
  });
  it("listing a tenant prefix returns only that tenant (whole-segment prefix)", async () => {
    const { store } = setup();
    for (const k of ["ta/a1", "ta/main/v1.json", "tab/b1", "tb/c1"]) await store.put("published", k, Buffer.from("x"), "text/plain");
    expect((await store.list("published", "ta/")).sort()).toEqual(["ta/a1", "ta/main/v1.json"]);
    expect(await store.list("published", "tab/")).toEqual(["tab/b1"]);
  });
  it("maxBytes: decided from METADATA - an oversized object is never downloaded or streamed", async () => {
    const { store, bs } = setup();
    await store.put("quarantine", K, Buffer.alloc(5000, 1), "application/octet-stream"); bs["demo-quarantine"]!.log.length = 0;
    await expect(store.get("quarantine", K, { maxBytes: 4000 })).rejects.toBeInstanceOf(ObjectTooLargeError);
    expect(bs["demo-quarantine"]!.log).toEqual([`meta:${K}`]); // metadata only: no stream, no download
    expect((await store.get("quarantine", K, { maxBytes: 5000 }))!.length).toBe(5000); // exactly the limit is fine
  });
  it("maxBytes: if metadata under-reports, the STREAM is capped and aborted after about one chunk over the limit", async () => {
    const { store, bs } = setup();
    bs["demo-quarantine"] = new FakeBucket("demo-quarantine"); bs["demo-quarantine"].objects.set(K, { data: Buffer.alloc(200_000, 7), reportedSize: 10 }); // lies: claims 10 bytes
    await expect(store.get("quarantine", K, { maxBytes: 4096 })).rejects.toBeInstanceOf(ObjectTooLargeError);
    await new Promise(r => setTimeout(r, 20)); // 'close' is emitted asynchronously after destroy()
    expect(bs["demo-quarantine"].streamed).toBeLessThanOrEqual(4096 + 2048); expect(bs["demo-quarantine"].streamDestroyed).toBe(true);
  });
  it("errors other than 'not found' are never hidden as 'missing'", async () => {
    const { store, bs } = setup(); await store.put("clean", K, Buffer.from("x"), "x/y"); bs["demo-clean"]!.failWith = { code: 403 };
    await expect(store.head("clean", K)).rejects.toThrow("denied"); await expect(store.get("clean", K, { maxBytes: 10 })).rejects.toThrow("denied");
  });
});

describe("GcsStore on the Cloud Storage emulator (real client library, real HTTP)", () => {
  const run = Math.random().toString(36).slice(2, 8), t = (s: string) => `gcs${run}-${s}`;
  const store = new GcsStore({ quarantine: "demo-pageloom-portal-quarantine", clean: "demo-pageloom-portal-clean", published: "demo-pageloom-portal-published" });
  it("the emulator is part of the test environment (not silently skipped)", () => { expect(process.env.FIREBASE_STORAGE_EMULATOR_HOST).toBeTruthy(); });
  it("put / head / get / list / delete, tenant-prefix isolation and zone separation", async () => {
    const A = `${t("a")}/main/v1.json`, A2 = `${t("a")}/aaa`, AB = `${t("ab")}/x`;
    await store.put("published", A, Buffer.from('{"v":1}'), "application/json"); await store.put("published", A2, Buffer.from("two"), "text/plain"); await store.put("published", AB, Buffer.from("other tenant"), "text/plain");
    await store.put("clean", A2, Buffer.from("same key, other bucket"), "text/plain");
    expect(await store.head("published", A)).toEqual({ size: 7 }); expect((await store.get("published", A))!.toString()).toBe('{"v":1}');
    expect((await store.list("published", `${t("a")}/`)).sort()).toEqual([A2, A].sort()); // never the "...ab" tenant
    expect(await store.list("published", `${t("ab")}/`)).toEqual([AB]);
    expect((await store.get("clean", A2))!.toString()).toBe("same key, other bucket"); expect(await store.get("clean", A)).toBeNull(); // zones are separate buckets
    expect(await store.head("published", `${t("a")}/missing`)).toBeNull(); expect(await store.get("published", `${t("a")}/missing`)).toBeNull();
    for (const k of [A, A2, AB]) await store.delete("published", k); await store.delete("clean", A2); await store.delete("clean", A2);
    expect(await store.list("published", `${t("a")}/`)).toEqual([]);
  });
  it("maxBytes against the real client: too big -> ObjectTooLargeError; exactly the limit -> content", async () => {
    const k = `${t("c")}/big`; await store.put("quarantine", k, Buffer.alloc(3000, 5), "application/octet-stream");
    await expect(store.get("quarantine", k, { maxBytes: 2999 })).rejects.toBeInstanceOf(ObjectTooLargeError);
    expect((await store.get("quarantine", k, { maxBytes: 3000 }))!.length).toBe(3000);
    await store.delete("quarantine", k);
  });
});
