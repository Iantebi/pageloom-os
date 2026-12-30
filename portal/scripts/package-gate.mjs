// Assembles the build context for ONE client's review gate, outside the repository: node scripts/package-gate.mjs <built copy folder> <new output folder>
// Refuses a copy without a valid identity manifest, and refuses to write into the repository or over an existing folder.
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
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

mkdirSync(out, { recursive: true });
for (const f of ["package.json", "package-lock.json", "src"]) cpSync(join(portal, f), join(out, f), { recursive: true });
cpSync(join(portal, "deploy/Dockerfile.gate"), join(out, "Dockerfile"));
cpSync(copy, join(out, "site"), { recursive: true });
const files = readdirSync(join(out, "site"), { recursive: true }).map(String).filter(f => statSync(join(out, "site", f)).isFile()).sort();
writeFileSync(join(out, "SHA256SUMS"), files.map(f => `${createHash("sha256").update(readFileSync(join(out, "site", f))).digest("hex")}  site/${f.replace(/\\/g, "/")}`).join("\n") + "\n");
console.log(`packaged ${files.length} files for tenant ${id.tenantId} / ${id.siteId}\nenvironment: PORTAL_ORIGIN, PUBLIC_ORIGIN, TENANT_ID=${id.tenantId} SITE_ID=${id.siteId} SOURCE_APP_ID=${id.sourceAppId}`);
