// One-off, local: downloads the 7 images the page uses from the client's public Base44 file host (they are not in the source backup),
// shrinks them and stores them as WebP in assets/img (git-ignored: client material). Re-run only to refresh them.
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
const here = path.dirname(fileURLToPath(import.meta.url));
const sharp = createRequire(import.meta.url)(path.join(here, "..", "..", "node_modules", "sharp"));
const S = path.join(here, "source", "src", "lib"), site = readFileSync(path.join(S, "site-content.js"), "utf8"), dear = readFileSync(path.join(S, "dear-content.js"), "utf8");
const base = site.match(/const PHOTOS = "([^"]+)"/)[1], urls = {};
for (const m of site.matchAll(/^\s+(\w+): `\$\{PHOTOS\}([^`]+)`/gm)) urls[m[1]] = base + m[2];
urls.howItWorks = dear.match(/howItWorks: "([^"]+)"/)[1];
const USED = ["hero", "embossing", "openJournal", "jewellery", "studio", "table", "howItWorks"]; // what the rendered sections use (see build.mjs check)
const out = path.join(here, "assets", "img"); mkdirSync(out, { recursive: true });
const map = {};
for (const k of USED) {
  const u = urls[k]; if (!u?.startsWith("https://")) throw new Error(`no url for ${k}`);
  const dest = path.join(out, `${k}.webp`);
  if (!existsSync(dest)) {
    const r = await fetch(u, { redirect: "follow", signal: AbortSignal.timeout(120_000) }); if (!r.ok || !/^image\//.test(r.headers.get("content-type") ?? "")) throw new Error(`${k}: HTTP ${r.status} ${r.headers.get("content-type")}`);
    const buf = Buffer.from(await r.arrayBuffer());
    await sharp(buf).rotate().resize({ width: k === "hero" ? 1800 : 1400, withoutEnlargement: true }).webp({ quality: 80 }).toFile(dest);
    console.log(k, (buf.length / 1e6).toFixed(1) + " MB ->", ((await sharp(dest).metadata()).size / 1e3).toFixed(0) + " KB");
  }
  map[u] = `img/${k}.webp`;
}
writeFileSync(path.join(here, "assets", "image-map.json"), JSON.stringify(map, null, 1));
console.log("images:", Object.keys(map).length);
