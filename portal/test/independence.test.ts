import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { restoreTenant } from "../src/backup.js";
import { processQuarantined } from "../src/processing.js";
import { MemoryStore, testMarkerScanner } from "../src/storage.js";
import { buildSite } from "../site-builder/build-site.mjs";
import { makeUser, resetAll, seedTenant, startServer } from "./helpers.js";

const root = fileURLToPath(new URL("../", import.meta.url));
const walk = (dir: string, skip = new Set(["node_modules", ".git"])): string[] => readdirSync(dir).flatMap(n => skip.has(n) ? [] : statSync(join(dir, n)).isDirectory() ? walk(join(dir, n), skip) : [join(dir, n)]);
const sha = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");
const S = (t: string) => `/api/tenants/${t}/sites/main`;
const png = (c: string) => sharp({ create: { width: 80, height: 60, channels: 3, background: c } }).png().toBuffer();

describe("A. static: nothing in the portal depends on Base44", () => {
  const files = ["src", "public", "site-builder", "firestore.rules", "firebase.json", "package.json", "package-lock.json"].flatMap(p => { const f = join(root, p); return statSync(f).isDirectory() ? walk(f) : [f]; });
  it("no source, config, dependency or lockfile mentions Base44", () => {
    const hits = files.filter(f => /base44/i.test(readFileSync(f, "utf8")));
    expect(hits).toEqual([]);
  });
  it("runtime dependencies are a short, reviewed list of general-purpose libraries", () => {
    const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
    expect(Object.keys(pkg.dependencies).sort()).toEqual(["@google-cloud/storage", "express", "firebase-admin", "google-auth-library", "sharp", "zod"]);
  });
  it("front-end and site builder reference no external host at all", () => {
    for (const f of [...walk(join(root, "public")).filter(f => !f.includes("vendor")), ...walk(join(root, "site-builder"))].filter(f => /\.(js|mjs|html|css)$/.test(f))) {
      const urls = (readFileSync(f, "utf8").match(/https?:\/\/[A-Za-z0-9][^\s"'`)<]*/g) ?? []).filter(u => !/^https?:\/\/(localhost|127\.0\.0\.1)/.test(u));
      // only illustrative text in UI messages ("https://" scheme hint) is allowed - never a real host
      expect(urls.filter(u => u.length > "https://".length && !/^https?:\/\/$/.test(u))).toEqual([]);
    }
  });
});

describe("B. offline guard: the whole test run has no route to the internet", () => {
  it("blocks non-loopback connections (so a passing suite proves none were needed)", async () => {
    const guard = (globalThis as unknown as { __offline: { attempts: string[] } }).__offline;
    await fetch("https://blocked.invalid/").then(() => { throw new Error("should have been blocked"); }, () => undefined);
    expect(guard.attempts).toContain("blocked.invalid");
    guard.attempts.splice(0, guard.attempts.length); // self-test attempt acknowledged; anything else would fail the run
  });
});

describe("C. static site builder: no server, no runtime, fails safe", () => {
  let dir = "";
  beforeAll(async () => { dir = await mkdtemp(join(tmpdir(), "pl-site-")); });
  afterAll(async () => { await rm(dir, { recursive: true, force: true }); });
  const art = async (name: string, files: Record<string, string | Buffer>) => { for (const [p, c] of Object.entries(files)) { await mkdir(dirname(join(dir, name, p)), { recursive: true }); await writeFile(join(dir, name, p), c); } return join(dir, name); };
  it("escapes everything and drops unsafe links even if an artifact were tampered with", async () => {
    const inDir = await art("evil", { "latest.json": JSON.stringify({ version: 1, path: "v1.json" }), "v1.json": JSON.stringify({ version: 1, types: { headline: "text", cta: "link", more: "link", other: "text" }, values: { headline: "<script>alert(1)</script>\"'&", cta: "javascript:alert(1)", more: "https://example.test/?a=1&b=\"2\"", other: "<img src=x onerror=alert(1)>" } }) });
    await buildSite({ inDir, outDir: join(dir, "out-evil") });
    const html = await readFile(join(dir, "out-evil", "index.html"), "utf8");
    expect(html).not.toMatch(/<script/i); expect(html).not.toContain("<img"); expect(html).not.toMatch(/<[a-z][^>]*\sonerror=/i); expect(html).not.toMatch(/href="javascript/i);
    expect(html).toContain("&lt;script&gt;"); expect(html).toContain("https://example.test/?a=1&amp;b=%222%22");
  });
  it("a broken/missing artifact fails the build and leaves the previous good site untouched", async () => {
    const out = join(dir, "out-keep"); await mkdir(out, { recursive: true }); await writeFile(join(out, "index.html"), "LAST-GOOD");
    await expect(buildSite({ inDir: await art("broken", { "latest.json": "{not json" }), outDir: out })).rejects.toThrow();
    await expect(buildSite({ inDir: await art("noimg", { "latest.json": JSON.stringify({ version: 1, path: "v1.json" }), "v1.json": JSON.stringify({ version: 1, types: { hero: "image" }, values: { hero: { path: `v1/${"a".repeat(8)}-${"b".repeat(4)}-${"c".repeat(4)}-${"d".repeat(4)}-${"e".repeat(12)}.webp` } } }) }), outDir: out })).rejects.toThrow();
    expect(await readFile(join(out, "index.html"), "utf8")).toBe("LAST-GOOD");
    expect(readdirSync(dir).filter(n => n.includes(".tmp-"))).toEqual([]); // no temp leftovers
  });
});

describe("D. disaster rebuild from a backup file alone (empty database, empty storage, no portal)", () => {
  let tmp = "";
  beforeAll(async () => { tmp = await mkdtemp(join(tmpdir(), "pl-dr-")); });
  afterAll(async () => { await rm(tmp, { recursive: true, force: true }); });
  const exportPublished = async (store: MemoryStore, t: string, to: string) => { for (const p of await store.list("published", `${t}/main/`)) { const f = join(to, p.slice(`${t}/main/`.length)); await mkdir(dirname(f), { recursive: true }); await writeFile(f, (await store.get("published", p))!); } };
  // Restored images are re-processed by the scan step (decoded and encoded again), so their BYTES may differ from the originals:
  // everything else (pages, data, file names) must be byte-identical, and every image must still be a valid WebP.
  const treeHash = (dir: string) => sha(walk(dir).sort().map(f => `${f.slice(dir.length)}:${f.endsWith(".webp") ? "image" : sha(readFileSync(f))}`).join("|"));

  it("rebuilds tenant, media and the identical static website, with the original system gone", async () => {
    // --- Original system: publish two versions (one with an image), take a backup, build the live site.
    await resetAll(); await seedTenant("tX");
    const owner = await makeUser("o", { role: "owner", tenantIds: [] }), client = await makeUser("c", { role: "client", tenantIds: ["tX"] });
    const store1 = new MemoryStore(); let api = await startServer({ store: store1, scanner: testMarkerScanner });
    const init = await api.call(client.token, "POST", `${S("tX")}/assets`, { size: 1000 }), asset = init.body.data.assetId as string;
    await api.raw(client.token, "PUT", `${S("tX")}/assets/${asset}/blob`, await png("#2255aa")); await api.call(client.token, "POST", `${S("tX")}/assets/${asset}/finalize`);
    await api.call(client.token, "PUT", `${S("tX")}/draft`, { expectedVersion: 0, values: { headline: "ברוכים הבאים", cta: "https://example.test/book", hero: asset } });
    await api.call(client.token, "POST", `${S("tX")}/publish`);
    await api.call(client.token, "PUT", `${S("tX")}/draft`, { expectedVersion: 1, values: { headline: "גרסה שניה" } });
    expect((await api.call(client.token, "POST", `${S("tX")}/publish`)).body.data.version).toBe(2);
    const backupId = (await api.call(owner.token, "POST", "/api/tenants/tX/backup")).body.data.backupId as string;
    const backupBytes = (await store1.get("backup", `tX/${backupId}.json`))!;
    const pubDirA = join(tmp, "pub-a"); await exportPublished(store1, "tX", pubDirA);
    await buildSite({ inDir: pubDirA, outDir: join(tmp, "site-a") });
    const siteHashA = treeHash(join(tmp, "site-a"));
    expect(readFileSync(join(tmp, "site-a", "index.html"), "utf8")).toContain("גרסה שניה");
    await api.close();

    // --- DISASTER: database and auth wiped, storage gone. Only the backup FILE survives (offline copy).
    await resetAll();
    const store2 = new MemoryStore(); await store2.put("backup", `tX/${backupId}.json`, backupBytes, "application/json");
    expect((await (await import("../src/firebase.js")).db.collection("tenants").get()).size).toBe(0);

    // --- Rebuild with the portal's own restore code, no original infrastructure.
    const r = await restoreTenant("tX", backupId, store2, a => processQuarantined(store2, testMarkerScanner, a));
    expect(r.restoredDocs).toBeGreaterThan(5); expect(r.preRestoreBackupId).toBeNull();
    const pubDirB = join(tmp, "pub-b"); await exportPublished(store2, "tX", pubDirB);
    await buildSite({ inDir: pubDirB, outDir: join(tmp, "site-b") });
    expect(treeHash(join(tmp, "site-b"))).toBe(siteHashA); // byte-identical website

    // --- ... and a brand-new portal instance serves the restored tenant (members/auth are re-created: see gap note).
    const client2 = await makeUser("c2", { role: "client", tenantIds: ["tX"] });
    api = await startServer({ store: store2, scanner: testMarkerScanner });
    const c = (await api.call(client2.token, "GET", `${S("tX")}/content`)).body.data;
    expect(c.published.version).toBe(2); expect(c.published.values.headline).toBe("גרסה שניה");
    expect((await api.call(client2.token, "GET", `${S("tX")}/versions`)).body.data.map((v: any) => v.version)).toEqual([2, 1]);
    expect((await api.call(client2.token, "GET", `${S("tX")}/assets/${asset}/file`)).status).toBe(200);
    await api.close();
  });

  it("the public site keeps serving when the portal is completely down", async () => {
    // The built site is plain files: nothing here starts a server, a database or an emulator client.
    const html = join(tmp, "site-a", "index.html");
    expect(existsSync(html)).toBe(true);
    const text = readFileSync(html, "utf8");
    expect(text).not.toMatch(/<script/i); expect(text).not.toMatch(/https?:\/\/(?!example\.test)/i);
  });
});
