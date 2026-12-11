import type { Readable } from "node:stream";
import { getStorage } from "firebase-admin/storage";
import { ObjectTooLargeError, type ObjectStore, type Zone } from "./storage.js";
import { assertSafeKey, assertSafePrefix } from "./storage-keys.js";

/** The small part of the Cloud Storage client this adapter uses (lets tests substitute a fake). */
export interface GcsFile {
  save(data: Buffer, o: { contentType: string; resumable: false }): Promise<unknown>;
  getMetadata(): Promise<[{ size?: string | number }, ...unknown[]]>;
  createReadStream(): Readable;
  download(): Promise<[Buffer, ...unknown[]]>;
  delete(o?: { ignoreNotFound?: boolean }): Promise<unknown>;
}
export interface GcsBucket {
  file(name: string): GcsFile;
  getFiles(o: { prefix: string; autoPaginate: true }): Promise<[{ name: string }[], ...unknown[]]>;
}

const BUCKET_NAME = /^[a-z0-9][a-z0-9._-]{2,62}$/;
const notFound = (e: unknown) => (e as { code?: number }).code === 404;

/**
 * ObjectStore on Google Cloud Storage. One bucket per zone (quarantine / clean / published, plus an optional "backup"
 * zone that lives in a separate project, E4; only the API passes it, never the scan service). Every key and prefix is
 * validated before any bucket call.
 */
export class GcsStore implements ObjectStore {
  constructor(
    private readonly buckets: Partial<Record<Zone, string>>,
    private readonly bucketOf: (name: string) => GcsBucket = n => getStorage().bucket(n) as unknown as GcsBucket,
    /** Optional fixed object-name prefix per zone (e.g. "prod/" in the shared backup bucket). Callers never see it. */
    private readonly prefixes: Partial<Record<Zone, string>> = {},
  ) {
    for (const p of Object.values(prefixes)) if (!/^[a-z0-9][a-z0-9-]{0,30}\/$/.test(p)) throw new Error("GcsStore: a zone prefix must look like \"prod/\"");
    for (const z of ["quarantine", "clean", "published"] as const) {
      const n = buckets[z];
      if (!n || !BUCKET_NAME.test(n)) throw new Error(`GcsStore: a valid bucket name is required for zone "${z}"`);
    }
    if (new Set(Object.values(buckets)).size !== Object.values(buckets).length) throw new Error("GcsStore: zones must use different buckets");
  }
  private bucket(zone: Zone): GcsBucket {
    const n = this.buckets[zone];
    if (!n) throw new Error(`GcsStore: zone "${zone}" is not configured`);
    return this.bucketOf(n);
  }

  private key(zone: Zone, path: string): string { return (this.prefixes[zone] ?? "") + assertSafeKey(path); }

  async put(zone: Zone, path: string, data: Buffer, contentType: string) {
    await this.bucket(zone).file(this.key(zone, path)).save(data, { contentType, resumable: false });
  }

  async head(zone: Zone, path: string): Promise<{ size: number } | null> {
    try { const [m] = await this.bucket(zone).file(this.key(zone, path)).getMetadata(); return { size: Number(m.size ?? 0) }; }
    catch (e) { if (notFound(e)) return null; throw e; }
  }

  async get(zone: Zone, path: string, opts: { maxBytes?: number } = {}): Promise<Buffer | null> {
    const file = this.bucket(zone).file(this.key(zone, path)), max = opts.maxBytes;
    if (max === undefined) {
      try { return (await file.download())[0]; } catch (e) { if (notFound(e)) return null; throw e; }
    }
    const head = await this.head(zone, path);
    if (!head) return null;
    if (head.size > max) throw new ObjectTooLargeError(head.size, max); // decided from metadata: not one byte is downloaded
    // metadata can be stale or wrong: the stream itself is capped as well
    const stream = file.createReadStream(), chunks: Buffer[] = [];
    let n = 0;
    try {
      for await (const c of stream) {
        n += (c as Buffer).length;
        if (n > max) { stream.destroy(); throw new ObjectTooLargeError(null, max); }
        chunks.push(c as Buffer);
      }
    } catch (e) { if (notFound(e)) return null; throw e; }
    return Buffer.concat(chunks);
  }

  async delete(zone: Zone, path: string) { await this.bucket(zone).file(this.key(zone, path)).delete({ ignoreNotFound: true }); }

  async list(zone: Zone, prefix: string): Promise<string[]> {
    const pre = this.prefixes[zone] ?? "";
    const [files] = await this.bucket(zone).getFiles({ prefix: pre + assertSafePrefix(prefix), autoPaginate: true });
    return files.map(f => f.name.slice(pre.length));
  }
}
