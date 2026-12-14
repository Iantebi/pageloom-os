// Run in the portal/ folder of the tree you are about to build: node scripts/predeploy-check.mjs
// Fails (exit 1) if the owner screen would be missing from the image, so a build from the wrong branch cannot silently replace it.
import { existsSync, readFileSync } from "node:fs";

const read = p => (existsSync(p) ? readFileSync(p, "utf8") : "");
const problems = [];
const need = (cond, msg) => { if (!cond) problems.push(msg); };

const app = read("public/app.js"), owner = read("public/owner.js"), api = read("src/app.ts"), docker = read("deploy/Dockerfile.api"), ignore = read(".dockerignore");
need(owner.includes("renderOwnerHome") && existsSync("public/owner-state.js"), "public/owner.js or owner-state.js is missing (owner screen)");
need(/import \{ renderOwnerHome \} from "\/owner\.js"/.test(app) && /isStaff\(\) && !current/.test(app), "public/app.js does not start staff on the client list");
need(api.includes('"/api/owner/clients"') && /guarded\("tenant\.create"/.test(api), "src/app.ts has no owner-only POST /api/owner/clients");
need(/^COPY templates \.\/templates\s*$/m.test(docker), "deploy/Dockerfile.api does not copy templates/ (new client would fail in the container)");
need(!/^\/?templates/m.test(ignore), ".dockerignore excludes templates/");
need(existsSync("templates/landing-basic/schema.json") && existsSync("templates/dear-ra-mona/schema.json"), "templates/*/schema.json missing");

if (problems.length) { console.error("PREDEPLOY CHECK FAILED:\n- " + problems.join("\n- ")); process.exit(1); }
console.log("PREDEPLOY CHECK OK: owner screen, owner-only endpoint and templates are in this tree.");
