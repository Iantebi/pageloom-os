import sharp from "sharp";
import type { Scanner } from "./storage.js";

export const LIMITS = { maxBytes: 5 * 1024 * 1024, maxPixels: 24_000_000, maxSide: 10_000, outputSide: 2400 } as const;

export type Rejection = "UNSUPPORTED_TYPE" | "TOO_LARGE" | "INFECTED" | "INVALID_IMAGE" | "TOO_MANY_PIXELS" | "ANIMATED";
export type PipelineResult =
  | { ok: true; out: Buffer; width: number; height: number }
  | { ok: false; reason: Rejection; final: true }
  | { ok: false; reason: "SCAN_FAILED"; final: false }; // scanner down: stays quarantined, may be retried

/** Real file type from magic bytes - the declared Content-Type and any file name are ignored. */
export function sniffImage(b: Buffer): "jpeg" | "png" | "webp" | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpeg";
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (b.length >= 12 && b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP") return "webp";
  return null; // SVG, GIF, HTML, EXE, PDF, ... all land here
}

/**
 * sniff -> size -> scan(original) -> bounded decode -> re-encode. Order matters: the scanner sees
 * the untouched upload, and nothing downstream runs if it cannot give a clean verdict.
 * Output is a brand-new WebP built from decoded pixels: appended payloads, polyglot tails and all
 * metadata (EXIF/GPS/ICC/XMP) from the original are gone by construction.
 */
export async function processImage(input: Buffer, scanner: Scanner): Promise<PipelineResult> {
  if (input.length > LIMITS.maxBytes) return { ok: false, reason: "TOO_LARGE", final: true };
  if (!sniffImage(input)) return { ok: false, reason: "UNSUPPORTED_TYPE", final: true };
  try {
    const r = await scanner.scan(input);
    if (r.verdict !== "clean") return { ok: false, reason: "INFECTED", final: true };
  } catch { return { ok: false, reason: "SCAN_FAILED", final: false }; }
  try {
    const probe = sharp(input, { limitInputPixels: LIMITS.maxPixels, failOn: "error" });
    const meta = await probe.metadata();
    if (!meta.width || !meta.height) return { ok: false, reason: "INVALID_IMAGE", final: true };
    if ((meta.pages ?? 1) > 1) return { ok: false, reason: "ANIMATED", final: true };
    if (meta.width > LIMITS.maxSide || meta.height > LIMITS.maxSide || meta.width * meta.height > LIMITS.maxPixels) return { ok: false, reason: "TOO_MANY_PIXELS", final: true };
    const { data, info } = await sharp(input, { limitInputPixels: LIMITS.maxPixels, failOn: "error" })
      .rotate() // apply EXIF orientation, then drop all metadata (sharp strips it unless asked to keep)
      .resize({ width: LIMITS.outputSide, height: LIMITS.outputSide, fit: "inside", withoutEnlargement: true })
      .webp({ quality: 82 })
      .toBuffer({ resolveWithObject: true });
    return { ok: true, out: data, width: info.width, height: info.height };
  } catch (e) {
    return { ok: false, reason: /pixel limit/i.test(String((e as Error).message)) ? "TOO_MANY_PIXELS" : "INVALID_IMAGE", final: true };
  }
}
