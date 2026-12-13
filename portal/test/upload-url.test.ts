import { createHash, createVerify, generateKeyPairSync } from "node:crypto";
import { Storage } from "@google-cloud/storage";
import { describe, expect, it } from "vitest";
import { ContentError } from "../src/content.js";
import { LIMITS } from "../src/media.js";
import { UPLOAD_TTL, createUploadSlots, type SigningBucket } from "../src/upload-url.js";

const UUID = "0b9a4c1e-7d2f-4a55-9b1c-3e8f6a7d5c21", NOW = Date.parse("2026-12-03T12:00:00Z");

/** What the builder hands to the Cloud Storage client, recorded. */
function recorder() {
  const calls: { key: string; cfg: Record<string, unknown> }[] = [];
  const bucket: SigningBucket = { file: key => ({ getSignedUrl: async cfg => { calls.push({ key, cfg }); return [`https://signed.example.test/${key}`]; } }) };
  return { calls, bucket };
}
const code = async (p: Promise<unknown>) => { try { await p; } catch (e) { return e instanceof ContentError ? `${e.status}:${e.code}` : `OTHER:${(e as Error).message}`; } return "NO_ERROR"; };

describe("upload slot builder: what is signed", () => {
  it("signs exactly: v4 PUT, fixed content type, size range 1..declared, no-overwrite, short expiry - and nothing client-controlled", async () => {
    const { calls, bucket } = recorder();
    const slot = await createUploadSlots({ bucket, now: () => NOW }).create({ tenantId: "tenant-a", assetId: UUID, declaredSize: 12_345 });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.key).toBe(`tenant-a/${UUID}`);
    expect(calls[0]!.cfg).toEqual({ version: "v4", action: "write", expires: NOW + 120_000, contentType: "application/octet-stream", extensionHeaders: { "x-goog-content-length-range": "1,12345", "x-goog-if-generation-match": "0" } });
    expect(slot).toEqual({ url: `https://signed.example.test/tenant-a/${UUID}`, method: "PUT", expiresAt: new Date(NOW + 120_000).toISOString(), headers: { "content-type": "application/octet-stream", "x-goog-content-length-range": "1,12345", "x-goog-if-generation-match": "0" } });
  });
  it("the size limit is enforced BEFORE signing: nothing over the cap, or malformed, is ever signed", async () => {
    const { calls, bucket } = recorder(), slots = createUploadSlots({ bucket, now: () => NOW });
    expect(await code(slots.create({ tenantId: "t", assetId: UUID, declaredSize: LIMITS.maxBytes }))).toBe("NO_ERROR"); // exactly the cap is fine
    expect(await code(slots.create({ tenantId: "t", assetId: UUID, declaredSize: LIMITS.maxBytes + 1 }))).toBe("413:TOO_LARGE");
    for (const n of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, "10" as unknown as number]) expect(await code(slots.create({ tenantId: "t", assetId: UUID, declaredSize: n })), String(n)).toBe("400:INVALID_SIZE");
    expect(calls).toHaveLength(1); // only the valid one reached the signer
  });
  it("refuses unsafe tenant ids and malformed asset ids (no traversal into another tenant's path)", async () => {
    const { calls, bucket } = recorder(), slots = createUploadSlots({ bucket });
    expect(await code(slots.create({ tenantId: "../other", assetId: UUID, declaredSize: 10 }))).toMatch(/^OTHER:unsafe object key/);
    expect(await code(slots.create({ tenantId: "a/b", assetId: UUID, declaredSize: 10 }))).toBe("NO_ERROR"); // two segments are still a safe shape; the tenant id itself comes from the server
    expect(await code(slots.create({ tenantId: "t", assetId: "not-a-uuid", declaredSize: 10 }))).toBe("400:INVALID_ASSET");
    expect(await code(slots.create({ tenantId: "t", assetId: `${UUID}/../x`, declaredSize: 10 }))).toBe("400:INVALID_ASSET");
    expect(calls).toHaveLength(1);
  });
  it("expiry is short and clamped", async () => {
    for (const [asked, expected] of [[undefined, 120], [5, 5], [0, 1], [-10, 1], [99_999, UPLOAD_TTL.maxSeconds]] as const) {
      const { calls, bucket } = recorder();
      await createUploadSlots({ bucket, ttlSeconds: asked, now: () => NOW }).create({ tenantId: "t", assetId: UUID, declaredSize: 10 });
      expect(calls[0]!.cfg.expires, String(asked)).toBe(NOW + expected * 1000);
    }
  });
});

// ---- an independent re-computation of the documented V4 signature, to PROVE what the signature binds ------------------
const enc = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, c => "%" + c.charCodeAt(0).toString(16).toUpperCase());
function verifyV4(url: string, req: { method: string; headers: Record<string, string> }, publicKey: ReturnType<typeof generateKeyPairSync>["publicKey"]): boolean {
  const u = new URL(url), q = new URLSearchParams(u.search), sig = q.get("X-Goog-Signature") ?? ""; q.delete("X-Goog-Signature");
  const query = [...q.entries()].map(([k, v]) => [enc(k), enc(v)] as const).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)).map(([k, v]) => `${k}=${v}`).join("&");
  const signed = (q.get("X-Goog-SignedHeaders") ?? "").split(";");
  const have: Record<string, string> = { host: u.host, ...Object.fromEntries(Object.entries(req.headers).map(([k, v]) => [k.toLowerCase(), v.trim()])) };
  const canonical = [req.method, u.pathname, query, signed.map(h => `${h}:${have[h] ?? ""}\n`).join(""), signed.join(";"), "UNSIGNED-PAYLOAD"].join("\n");
  const scope = (q.get("X-Goog-Credential") ?? "").split("/").slice(1).join("/");
  const toSign = `GOOG4-RSA-SHA256\n${q.get("X-Goog-Date")}\n${scope}\n${createHash("sha256").update(canonical).digest("hex")}`;
  return createVerify("RSA-SHA256").update(toSign).verify(publicKey, sig, "hex");
}

describe("the signature really binds size range, content type, method, object path and expiry (offline, throwaway key)", () => {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const make = async () => {
    // The emulator sets STORAGE_EMULATOR_HOST for the whole test process; the real client would then sign for 127.0.0.1.
    // Remove it just while signing so the URL targets storage.googleapis.com, exactly as in the cloud.
    const saved = { a: process.env.STORAGE_EMULATOR_HOST, b: process.env.FIREBASE_STORAGE_EMULATOR_HOST };
    delete process.env.STORAGE_EMULATOR_HOST; delete process.env.FIREBASE_STORAGE_EMULATOR_HOST;
    try {
      const storage = new Storage({ projectId: "demo-test", credentials: { client_email: "portal-api@demo-test.iam.gserviceaccount.com", private_key: privateKey.export({ type: "pkcs8", format: "pem" }).toString() } });
      const slot = await createUploadSlots({ bucket: storage.bucket("demo-quarantine") as unknown as SigningBucket }).create({ tenantId: "tenant-a", assetId: UUID, declaredSize: 4000 });
      return { slot, req: { method: slot.method as string, headers: slot.headers } };
    } finally { if (saved.a !== undefined) process.env.STORAGE_EMULATOR_HOST = saved.a; if (saved.b !== undefined) process.env.FIREBASE_STORAGE_EMULATOR_HOST = saved.b; }
  };
  it("the URL carries the expected V4 parameters and signed headers", async () => {
    const { slot } = await make(), q = new URL(slot.url).searchParams;
    expect(new URL(slot.url).host).toBe("storage.googleapis.com"); expect(new URL(slot.url).pathname).toBe(`/demo-quarantine/tenant-a/${UUID}`);
    expect(q.get("X-Goog-Algorithm")).toBe("GOOG4-RSA-SHA256"); expect(q.get("X-Goog-Credential")).toContain("portal-api@demo-test.iam.gserviceaccount.com");
    expect(q.get("X-Goog-Expires")).toBe("120");
    expect(q.get("X-Goog-SignedHeaders")!.split(";")).toEqual(["content-type", "host", "x-goog-content-length-range", "x-goog-if-generation-match"]);
  });
  it("the untouched request verifies; every tampering breaks the signature", async () => {
    const { slot, req } = await make(), ok = (r: typeof req, url = slot.url) => verifyV4(url, r, publicKey);
    expect(ok(req)).toBe(true);
    expect(ok({ ...req, headers: { ...req.headers, "x-goog-content-length-range": "1,6000000" } }), "larger size range").toBe(false);
    expect(ok({ ...req, headers: { ...req.headers, "x-goog-content-length-range": "0,4000" } }), "different range").toBe(false);
    const { "x-goog-content-length-range": _drop, ...withoutRange } = req.headers; expect(ok({ ...req, headers: withoutRange }), "range header omitted").toBe(false);
    const { "x-goog-if-generation-match": _drop2, ...withoutPrecondition } = req.headers; expect(ok({ ...req, headers: withoutPrecondition }), "no-overwrite precondition omitted").toBe(false);
    expect(ok({ ...req, headers: { ...req.headers, "content-type": "text/html" } }), "other content type").toBe(false);
    expect(ok({ ...req, method: "GET" }), "other method").toBe(false);
    expect(ok(req, slot.url.replace(`tenant-a/${UUID}`, `tenant-b/${UUID}`)), "another tenant's object path").toBe(false);
    expect(ok(req, slot.url.replace("X-Goog-Expires=120", "X-Goog-Expires=300")), "longer expiry").toBe(false);
    expect(ok(req, slot.url.replace(/X-Goog-Signature=[0-9a-f]{8}/, "X-Goog-Signature=00000000")), "forged signature").toBe(false);
  });
  it("a different private key cannot produce a signature that verifies (the checker itself is not vacuous)", async () => {
    const other = generateKeyPairSync("rsa", { modulusLength: 2048 }), { slot, req } = await make();
    expect(verifyV4(slot.url, req, other.publicKey)).toBe(false);
  });
});
