import type { ObjectStore, Zone } from "../src/storage.js";

/**
 * Mirrors the production split of duties under the IAM that E2 granted:
 *   - the PROCESSING identity (portal-scan, later the scan Job) reads/deletes quarantine and creates in clean;
 *   - the API identity (portal-api) reads clean and writes published (and only creates in quarantine, via signed URLs).
 * The current API finalize runs both halves in one process, so for the live check each operation is sent to the
 * identity that is ALLOWED to do it. In E3 the Job does the processing half for real.
 */
export class RoutedStore implements ObjectStore {
  constructor(private readonly api: ObjectStore, private readonly scan: ObjectStore) {}
  private pick(zone: Zone, op: "put" | "get" | "head" | "delete" | "list"): ObjectStore {
    if (zone === "quarantine") return this.scan;
    if (zone === "clean") return op === "put" || op === "delete" ? this.scan : this.api;
    if (zone === "published") return this.api;
    throw new Error(`zone "${zone}" is not routed`);
  }
  put(zone: Zone, path: string, data: Buffer, contentType: string) { return this.pick(zone, "put").put(zone, path, data, contentType); }
  get(zone: Zone, path: string, opts?: { maxBytes?: number }) { return this.pick(zone, "get").get(zone, path, opts); }
  head(zone: Zone, path: string) { return this.pick(zone, "head").head(zone, path); }
  delete(zone: Zone, path: string) { return this.pick(zone, "delete").delete(zone, path); }
  list(zone: Zone, prefix: string) { return this.pick(zone, "list").list(zone, prefix); }
}
