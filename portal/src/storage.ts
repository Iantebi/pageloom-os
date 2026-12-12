/**
 * Object storage abstraction. Prototype = in-memory. Production = two GCS buckets: a private
 * QUARANTINE bucket (write via short-lived signed URL, never served) and a CLEAN bucket
 * (written only by the processing job's service account). Nothing is served from quarantine.
 */
export type Zone = "quarantine" | "clean" | "published" | "backup";
/** Thrown by get() when an object is (or turns out to be while streaming) larger than the caller's limit. */
export class ObjectTooLargeError extends Error {
  constructor(readonly size: number | null, readonly limit: number) { super(`object exceeds the ${limit}-byte limit`); this.name = "ObjectTooLargeError"; }
}
export interface ObjectStore {
  put(zone: Zone, path: string, data: Buffer, contentType: string): Promise<void>;
  /** With maxBytes the size is checked from METADATA first (nothing is downloaded if it is too big) and again while streaming. */
  get(zone: Zone, path: string, opts?: { maxBytes?: number }): Promise<Buffer | null>;
  /** Size without reading the bytes; null when the object does not exist. */
  head(zone: Zone, path: string): Promise<{ size: number } | null>;
  delete(zone: Zone, path: string): Promise<void>;
  list(zone: Zone, prefix: string): Promise<string[]>;
}
export class MemoryStore implements ObjectStore {
  private m = new Map<string, Buffer>();
  async put(zone: Zone, path: string, data: Buffer, _contentType?: string) { this.m.set(`${zone}:${path}`, Buffer.from(data)); }
  async get(zone: Zone, path: string, opts: { maxBytes?: number } = {}) {
    const b = this.m.get(`${zone}:${path}`) ?? null;
    if (b && opts.maxBytes !== undefined && b.length > opts.maxBytes) throw new ObjectTooLargeError(b.length, opts.maxBytes);
    return b;
  }
  async head(zone: Zone, path: string) { const b = this.m.get(`${zone}:${path}`); return b ? { size: b.length } : null; }
  async delete(zone: Zone, path: string) { this.m.delete(`${zone}:${path}`); }
  async list(zone: Zone, prefix: string) { return this.paths(zone).filter(p => p.startsWith(prefix)); }
  has(zone: Zone, path: string) { return this.m.has(`${zone}:${path}`); }
  paths(zone: Zone) { return [...this.m.keys()].filter(k => k.startsWith(zone + ":")).map(k => k.slice(zone.length + 1)); }
}

export type ScanResult = { verdict: "clean" } | { verdict: "infected"; signature: string };
/** scan() must THROW when it cannot give a verdict. The pipeline treats any throw as "not clean". */
export interface Scanner { scan(data: Buffer): Promise<ScanResult> }
/** Default: no scanner configured = nothing is ever published (fail closed). */
export const failClosedScanner: Scanner = { async scan() { throw new Error("scanner unavailable"); } };
/** TEST-ONLY stand-in for ClamAV: flags a harmless marker string. Never wire this into production. */
export const TEST_MALWARE_MARKER = "PAGELOOM-TEST-MALWARE-SIGNATURE";
export const testMarkerScanner: Scanner = {
  async scan(data) { return data.includes(TEST_MALWARE_MARKER) ? { verdict: "infected", signature: "TEST-MARKER" } : { verdict: "clean" }; },
};
