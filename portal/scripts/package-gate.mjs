// Assembles the build context for ONE client's review gate, outside the repository: node scripts/package-gate.mjs <built copy folder> <new output folder>
// Refuses a copy without a valid identity manifest, and refuses to write into the repository or over an existing folder.
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, posix, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const portal = resolve(dirname(fileURLToPath(import.meta.url)), ".."), [copy, out] = process.argv.slice(2).map(p => resolve(p));
const fail = m => { console.error("PACKAGE FAILED: " + m); process.exit(1); };
if (!copy || !out) fail("usage: <built copy folder> <new output folder>");
const inside = relative(resolve(portal, ".."), out);
if (!(isAbsolute(inside) || inside === ".." || inside.startsWith(".." + sep))) fail("the output holds client material: choose a folder outside the repository");
if (existsSync(out)) fail("the output folder already exists");
let id;
try { id = JSON.parse(readFileSync(join(copy, ".site-identity.json"), "utf8")); } catch { fail("the copy has no readable .site-identity.json"); }
if (![id.tenantId, id.siteId].every(v => typeof v === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(v)) || !/^[a-f0-9]{24}$/.test(id.sourceAppId) || !existsSync(join(copy, "index.html"))) fail("the copy's identity is incomplete or it has no index.html");

// a reused build folder could hold another client's files: refuse links, any mention of a different source app, and files nothing refers to
const entries = readdirSync(copy, { recursive: true, withFileTypes: true }), files = new Map(); // path inside the copy -> its text, or "" for binary
for (const e of entries) {
  if (e.isSymbolicLink()) fail(`the copy holds a link: ${e.name}`);
  if (!e.isFile()) continue;
  const path = join(e.parentPath, e.name), text = /\.(html|js|css|json|svg|txt|webmanifest)$/i.test(e.name) ? readFileSync(path, "utf8") : "";
  files.set(relative(copy, path).split(sep).join("/"), text);
  for (const m of text.matchAll(/(?:apps|images\/public|files\/mp\/public)\/([a-f0-9]{24})(?![a-f0-9])/g)) if (m[1] !== id.sourceAppId) fail(`${e.name} refers to another app`);
}
const mentions = (text, path, fromRoot) => [path, encodeURI(path)].some(n => new RegExp(`(?<![\\w.\\/-])${fromRoot ? (path.includes("/") ? "/?" : "/") : "(?:\\./)?"}${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=$|["'\`)\\]}\\s?#,;<>&|\\\\]|\\.(?!\\w))`).test(text)); // a reference ends at a delimiter: "a.jpg%20b.webp" or "a.jpg.webp" is not "a.jpg"
// every file must be reachable from a page: by its path inside the copy, or its path relative to the file that names it
const reached = new Set([...files.keys()].filter(f => /(^|^[^.].*\/)index\.html$|^(\.site-identity\.json|favicon\.ico|robots\.txt)$/.test(f) && (f.indexOf("/") < 0 || (id.pages ?? []).some(x => f === x.replace(/^\/|\/$/g, "") + "/index.html"))));
for (const from of reached) {
  const text = files.get(from);
  if (!text) continue;
  for (const f of files.keys()) {
    const near = posix.relative(posix.dirname(from), f);
    // whole references only: "assets/logo.png" must not count as a reference to "logo.png" (a Set visits what is added while iterating)
    if (!reached.has(f) && (mentions(text, f, true) || mentions(text, near, false))) reached.add(f);
  }
}
const stray = [...files.keys()].filter(f => !reached.has(f));
if (stray.length) fail(`nothing in the copy refers to: ${stray.slice(0, 10).join(", ")}. Build into an empty folder`);

mkdirSync(out, { recursive: true });
for (const f of ["package.json", "package-lock.json", "src"]) cpSync(join(portal, f), join(out, f), { recursive: true });
cpSync(join(portal, "deploy/Dockerfile.gate"), join(out, "Dockerfile"));
cpSync(copy, join(out, "site"), { recursive: true });
const packed = readdirSync(join(out, "site"), { recursive: true }).map(String).filter(f => statSync(join(out, "site", f)).isFile()).sort();
writeFileSync(join(out, "SHA256SUMS"), packed.map(f => `${createHash("sha256").update(readFileSync(join(out, "site", f))).digest("hex")}  site/${f.replace(/\\/g, "/")}`).join("\n") + "\n");
console.log(`packaged ${packed.length} files for tenant ${id.tenantId} / ${id.siteId}\nenvironment: PORTAL_ORIGIN, PUBLIC_ORIGIN, TENANT_ID=${id.tenantId} SITE_ID=${id.siteId} SOURCE_APP_ID=${id.sourceAppId}`);
