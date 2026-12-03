import { ContentError } from "./content.js";
import { LIMITS } from "./media.js";
import { assertSafeKey } from "./storage-keys.js";

/**
 * Direct-to-bucket uploads. The browser never gets a credential: it gets ONE signed PUT URL for ONE object path, and
 * everything that matters is part of the signature, so the client can neither change nor drop it:
 *   - the object path        (tenant/asset, chosen by the server)
 *   - content-type           (fixed)
 *   - x-goog-content-length-range: 1,<declared size>   Cloud Storage rejects (400) any body outside the range
 *   - x-goog-if-generation-match: 0                    no overwrite: a second PUT to the same path fails (412)
 *   - expiry                 (short)
 * The declared size is validated BEFORE signing (never above LIMITS.maxBytes), so the bucket itself enforces the cap.
 */
export interface UploadSlot { url: string; method: "PUT"; headers: Record<string, string>; expiresAt: string }
export interface UploadSlots { create(input: { tenantId: string; assetId: string; declaredSize: number }): Promise<UploadSlot> }

export interface SignableFile {
  getSignedUrl(cfg: { version: "v4"; action: "write"; expires: number; contentType: string; extensionHeaders: Record<string, string> }): Promise<[string, ...unknown[]]>;
}
export interface SigningBucket { file(name: string): SignableFile }

export const UPLOAD_TTL = { defaultSeconds: 120, maxSeconds: 300 } as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function createUploadSlots(o: { bucket: SigningBucket; ttlSeconds?: number; now?: () => number }): UploadSlots {
  const ttl = Math.min(Math.max(1, Math.floor(o.ttlSeconds ?? UPLOAD_TTL.defaultSeconds)), UPLOAD_TTL.maxSeconds);
  const now = o.now ?? Date.now;
  return {
    async create({ tenantId, assetId, declaredSize }) {
      if (!Number.isInteger(declaredSize) || declaredSize < 1) throw new ContentError(400, "INVALID_SIZE", "Invalid declared size");
      if (declaredSize > LIMITS.maxBytes) throw new ContentError(413, "TOO_LARGE", "File too large"); // no URL is ever signed for an over-limit size
      if (!UUID.test(assetId)) throw new ContentError(400, "INVALID_ASSET", "Invalid asset id");
      const key = assertSafeKey(`${tenantId}/${assetId}`);
      const headers = { "content-type": "application/octet-stream", "x-goog-content-length-range": `1,${declaredSize}`, "x-goog-if-generation-match": "0" };
      const expires = now() + ttl * 1000;
      const [url] = await o.bucket.file(key).getSignedUrl({ version: "v4", action: "write", expires, contentType: headers["content-type"], extensionHeaders: { "x-goog-content-length-range": headers["x-goog-content-length-range"], "x-goog-if-generation-match": headers["x-goog-if-generation-match"] } });
      return { url, method: "PUT", headers, expiresAt: new Date(expires).toISOString() };
    },
  };
}
