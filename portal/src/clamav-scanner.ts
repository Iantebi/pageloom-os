import { connect } from "node:net";
import type { Scanner, ScanResult } from "./storage.js";

/**
 * Scanner backed by a local clamd (INSTREAM over TCP). It THROWS unless clamd returns an unambiguous verdict:
 *   "stream: OK" -> clean;  "stream: <name> FOUND" -> infected;  anything else (error, truncated, timeout, refused) -> throw.
 * media.ts turns a throw into "scan_failed" (nothing published). The caller also never trusts silence: a timeout is a throw.
 */
export function createClamdScanner(o: { host?: string; port?: number; timeoutMs?: number } = {}): Scanner {
  const host = o.host ?? "127.0.0.1", port = o.port ?? 3310, timeoutMs = o.timeoutMs ?? 60_000;
  return {
    scan(data: Buffer): Promise<ScanResult> {
      return new Promise<ScanResult>((resolve, reject) => {
        const sock = connect({ host, port });
        const chunks: Buffer[] = [];
        let settled = false;
        const done = (fn: () => void) => { if (settled) return; settled = true; sock.destroy(); fn(); };
        sock.setTimeout(timeoutMs, () => done(() => reject(new Error("clamd timeout"))));
        sock.on("error", e => done(() => reject(new Error(`clamd unavailable: ${e.message}`))));
        sock.on("data", c => chunks.push(c));
        sock.on("end", () => done(() => {
          const reply = Buffer.concat(chunks).toString("utf8").replace(/\0/g, "").trim();
          if (reply === "stream: OK") return resolve({ verdict: "clean" });
          const m = /^stream: (.{1,200}) FOUND$/.exec(reply);
          if (m) return resolve({ verdict: "infected", signature: m[1]! });
          reject(new Error("clamd gave no clear verdict"));
        }));
        sock.on("connect", () => {
          sock.write("zINSTREAM\0");
          for (let i = 0; i < data.length; i += 64 * 1024) {
            const part = data.subarray(i, i + 64 * 1024), len = Buffer.alloc(4); len.writeUInt32BE(part.length);
            sock.write(len); sock.write(part);
          }
          sock.write(Buffer.alloc(4)); // zero-length chunk = end of stream
        });
      });
    },
  };
}
