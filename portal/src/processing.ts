import { LIMITS, processImage } from "./media.js";
import { ObjectTooLargeError, type ObjectStore, type Scanner } from "./storage.js";

/**
 * The part of "finalize" that needs access to the QUARANTINE bucket: size check, read, scan, re-encode, write to clean, delete
 * from quarantine. It is a function of (store, scanner) so the SAME code runs in two places:
 *  - in-process (development, tests): store and scanner are local;
 *  - in the private scan service, under the portal-scan identity (the API identity cannot read quarantine at all).
 * It never touches Firestore: the caller records the outcome.
 */
export type ProcessOutcome =
  | { outcome: "upload_missing" }                                  // signed-upload mode: nothing arrived in quarantine (retryable)
  | { outcome: "object_missing" }                                  // in-process mode: the object vanished (final)
  | { outcome: "rejected"; reason: string; size?: number }         // final: quarantine copy already deleted
  | { outcome: "scan_failed"; reason: string; size?: number }      // scanner could not give a verdict: stays quarantined, retryable
  | { outcome: "clean"; width: number; height: number; outBytes: number; size?: number };

export interface ProcessRequest { tenantId: string; assetId: string; limit: number; checkHead: boolean }
export type Processor = (r: ProcessRequest) => Promise<ProcessOutcome>;

export async function processQuarantined(store: ObjectStore, scanner: Scanner, a: ProcessRequest): Promise<ProcessOutcome> {
  const key = `${a.tenantId}/${a.assetId}`;
  const limit = Math.min(a.limit, LIMITS.maxBytes);
  const reject = async (reason: string, size?: number): Promise<ProcessOutcome> => { await store.delete("quarantine", key); return { outcome: "rejected", reason, size }; };
  let size: number | undefined;
  if (a.checkHead) {
    const head = await store.head("quarantine", key); // size from metadata: nothing is downloaded yet
    if (!head) return { outcome: "upload_missing" };
    size = head.size;
    if (head.size > limit) return reject("TOO_LARGE", size);
  }
  let raw: Buffer | null;
  try { raw = await store.get("quarantine", key, { maxBytes: limit }); }
  catch (e) { if (e instanceof ObjectTooLargeError) return reject("TOO_LARGE", size); throw e; }
  if (!raw) return { outcome: "object_missing" };
  const r = await processImage(raw, scanner);
  if (r.ok) {
    await store.put("clean", `${key}.webp`, r.out, "image/webp"); // only now does anything exist in the clean zone
    await store.delete("quarantine", key);
    return { outcome: "clean", width: r.width, height: r.height, outBytes: r.out.length, size };
  }
  return r.final ? { outcome: "rejected", reason: r.reason, size } : { outcome: "scan_failed", reason: r.reason, size };
}
