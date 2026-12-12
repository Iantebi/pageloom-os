import type { ProcessOutcome, ProcessRequest, Processor } from "./processing.js";

/**
 * API-side client of the private scan service. FAIL CLOSED: whatever goes wrong (no token, network, timeout, any non-200 status,
 * an answer that is not exactly one of the known outcomes) the asset is reported as "scan_failed": it stays in quarantine,
 * nothing is published, and the client may retry finalize. The only way to "clean" is a well-formed answer from the service.
 */
export interface RemoteProcessorOptions {
  url: string;                                      // scan service base URL (https, or http only for loopback in tests)
  getIdToken: () => Promise<string>;                // Google ID token for this URL (audience = the service URL)
  timeoutMs?: number;                               // default 120 s (ClamAV cold start)
  fetchImpl?: typeof fetch;
}

const FAILED: ProcessOutcome = { outcome: "scan_failed", reason: "SCAN_FAILED" };
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;

export function parseOutcome(x: unknown): ProcessOutcome | null {
  if (!x || typeof x !== "object") return null;
  const o = x as Record<string, unknown>;
  const size = o.size === undefined ? undefined : isNum(o.size) ? o.size : null;
  if (size === null) return null;
  switch (o.outcome) {
    case "upload_missing": return { outcome: "upload_missing" };
    case "object_missing": return { outcome: "object_missing" };
    case "rejected": return typeof o.reason === "string" && o.reason.length <= 40 ? { outcome: "rejected", reason: o.reason, size } : null;
    case "scan_failed": return { outcome: "scan_failed", reason: "SCAN_FAILED", size };
    case "clean": return isNum(o.width) && isNum(o.height) && isNum(o.outBytes) ? { outcome: "clean", width: o.width, height: o.height, outBytes: o.outBytes, size } : null;
    default: return null;
  }
}

export function createRemoteProcessor(o: RemoteProcessorOptions): Processor {
  const u = new URL(o.url);
  const loopback = ["127.0.0.1", "localhost", "[::1]"].includes(u.hostname);
  if (u.protocol !== "https:" && !(u.protocol === "http:" && loopback)) throw new Error("scan service URL must be https (http only on loopback)");
  const doFetch = o.fetchImpl ?? fetch, timeout = o.timeoutMs ?? 120_000;
  return async (r: ProcessRequest) => {
    try {
      const token = await o.getIdToken();
      const res = await doFetch(new URL("/scan", u), {
        method: "POST", signal: AbortSignal.timeout(timeout),
        headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
        body: JSON.stringify({ tenantId: r.tenantId, assetId: r.assetId, limit: r.limit, checkHead: r.checkHead }),
      });
      if (res.status !== 200) return FAILED;
      return parseOutcome(await res.json()) ?? FAILED;
    } catch { return FAILED; }
  };
}
