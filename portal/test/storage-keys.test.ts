import { describe, expect, it } from "vitest";
import { assertSafeKey, assertSafePrefix } from "../src/storage-keys.js";

const UUID = "0b9a4c1e-7d2f-4a55-9b1c-3e8f6a7d5c21";
describe("object keys (last line of defence before any bucket call)", () => {
  it("accepts exactly the shapes the server builds", () => {
    for (const k of [`tenant-a/${UUID}`, `tenant-a/${UUID}.webp`, "tenant-a/main/v1.json", "tenant-a/main/latest.json", `tenant-a/main/v12/${UUID}.webp`, `livecheck-e267a43a6d-a/${UUID}`]) expect(assertSafeKey(k)).toBe(k);
  });
  it("rejects traversal, empty or hidden segments, odd characters, bad depth and length", () => {
    const bad = ["", "a", "/a/b", "a//b", "a/../b", "../a/b", "a/./b", "a/b/", "a\\b", "a/b%2e%2e", "a/.hidden", "a/b c", "a/b\u0000c", "a/b?x=1", "a/ב", `a/${"x".repeat(129)}`, `${"s/".repeat(7)}x`, "a/b/c/d/e/f/g", "tenant:a/b", "a/b#frag"];
    for (const k of bad) expect(() => assertSafeKey(k), JSON.stringify(k)).toThrow("unsafe object key");
    expect(() => assertSafeKey(`a/${"x".repeat(600)}`)).toThrow();
    expect(() => assertSafeKey(undefined as unknown as string)).toThrow();
  });
  it("a listing prefix must name whole segments and end with '/': 'tenantA' would also match 'tenantAB/...'", () => {
    expect(assertSafePrefix("tenant-a/")).toBe("tenant-a/"); expect(assertSafePrefix("tenant-a/main/")).toBe("tenant-a/main/");
    for (const p of ["", "/", "tenant-a", "tenant-a/main", "../", "a/../", "a//", "a b/", "/a/", "a\\/"]) expect(() => assertSafePrefix(p), JSON.stringify(p)).toThrow("unsafe object prefix");
  });
});
