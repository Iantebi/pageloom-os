import { createHmac } from "node:crypto";

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
export function base32Decode(s: string): Buffer {
  let bits = 0, value = 0; const out: number[] = [];
  for (const ch of s.replace(/=+$/, "").replace(/\s+/g, "").toUpperCase()) {
    const idx = B32.indexOf(ch); if (idx < 0) throw new Error("invalid base32");
    value = (value << 5) | idx; bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}
/** RFC 6238 time-based one-time password (HMAC-SHA1 by default). */
export function totp(secret: Buffer, timeMs: number, o: { digits?: number; periodSec?: number; algo?: string } = {}): string {
  const digits = o.digits ?? 6, period = o.periodSec ?? 30, algo = (o.algo ?? "sha1").toLowerCase().replace("-", "");
  const counter = Buffer.alloc(8); counter.writeBigUInt64BE(BigInt(Math.floor(timeMs / 1000 / period)));
  const h = createHmac(algo, secret).update(counter).digest(), off = h[h.length - 1]! & 0xf;
  const code = (((h[off]! & 0x7f) << 24) | (h[off + 1]! << 16) | (h[off + 2]! << 8) | h[off + 3]!) % 10 ** digits;
  return String(code).padStart(digits, "0");
}
