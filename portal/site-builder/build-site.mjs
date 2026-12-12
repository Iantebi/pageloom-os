#!/usr/bin/env node
// Static site builder: turns the PUBLISHED artifacts (latest.json -> vN.json + images) into plain HTML.
// Zero dependencies, zero network, no portal, database or third-party platform code. In production CI syncs the published
// bucket to a folder, runs this, and deploys the output to hosting. Usage: node build-site.mjs <inDir> <outDir>
import { copyFile, mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const esc = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const safeHref = v => { try { const u = new URL(v); return ["https:", "mailto:", "tel:"].includes(u.protocol) ? u.href : null; } catch { return null; } };
const IMG = /^v\d+\/[0-9a-f-]{36}\.webp$/;
const CSS = "body{font-family:system-ui,Arial,sans-serif;max-width:48rem;margin:0 auto;padding:1.5rem;line-height:1.6;color:#1b1f2a}h1{font-size:2rem}img{max-width:100%;height:auto;border-radius:8px}a.cta{display:inline-block;padding:.6rem 1.2rem;background:#2f4bd8;color:#fff;border-radius:8px;text-decoration:none}\n";

/**
 * Builds into a temp folder and swaps it in only on success, so a failed build (missing/corrupt
 * artifact, missing image) leaves the previous good site untouched.
 */
export async function buildSite({ inDir, outDir, lang = "he" }) {
  const latest = JSON.parse(await readFile(join(inDir, "latest.json"), "utf8"));
  if (!/^v\d+\.json$/.test(latest.path)) throw new Error("latest.json: invalid path");
  const art = JSON.parse(await readFile(join(inDir, latest.path), "utf8"));
  if (art.version !== latest.version || typeof art.values !== "object" || typeof art.types !== "object") throw new Error("artifact: inconsistent");
  const tmp = `${outDir}.tmp-${process.pid}`;
  await rm(tmp, { recursive: true, force: true }); await mkdir(join(tmp, "images"), { recursive: true });
  try {
    const body = []; let h1 = false;
    for (const [id, type] of Object.entries(art.types)) {
      const v = art.values[id];
      if (v === undefined || v === "") continue;
      if (type === "text") { body.push(h1 ? `<p data-field="${esc(id)}">${esc(v)}</p>` : `<h1 data-field="${esc(id)}">${esc(v)}</h1>`); h1 = true; }
      else if (type === "link") { const href = safeHref(v); if (href) body.push(`<p><a class="cta" href="${esc(href)}" rel="noopener noreferrer">${esc(href)}</a></p>`); }
      else if (type === "image" && v && typeof v === "object" && IMG.test(v.path)) {
        const file = v.path.split("/")[1];
        await copyFile(join(inDir, v.path), join(tmp, "images", file)); // throws if the file is missing -> build fails safe
        body.push(`<img src="images/${esc(file)}" alt=""${v.width ? ` width="${Number(v.width)}" height="${Number(v.height)}"` : ""}>`);
      }
    }
    const html = `<!doctype html>\n<html lang="${esc(lang)}" dir="${lang === "he" ? "rtl" : "ltr"}">\n<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self'; style-src 'self'"><title>PageLoom site v${Number(art.version)}</title><link rel="stylesheet" href="site.css"></head>\n<body>\n${body.join("\n")}\n</body>\n</html>\n`;
    await writeFile(join(tmp, "index.html"), html); await writeFile(join(tmp, "site.css"), CSS);
    await rm(outDir, { recursive: true, force: true }); await rename(tmp, outDir);
    return { version: art.version, files: (await readdir(outDir)).length };
  } catch (e) { await rm(tmp, { recursive: true, force: true }); throw e; }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [inDir, outDir] = process.argv.slice(2);
  if (!inDir || !outDir) { console.error("usage: node build-site.mjs <inDir> <outDir>"); process.exit(2); }
  buildSite({ inDir, outDir }).then(r => console.log(`built version ${r.version}`), e => { console.error(`BUILD FAILED (previous output kept): ${e.message}`); process.exit(1); });
}
