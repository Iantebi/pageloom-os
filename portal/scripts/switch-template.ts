// Staff tool: move an existing client's site to another template. Dry run unless --apply. Same project allow-list as onboard-client.ts.
// usage (from portal/): node node_modules/tsx/dist/cli.mjs scripts/switch-template.ts --tenant <id> --site main --template <name> [--source-app <id>] [--review-origin https://…] [--apply --backup-dir <private folder>]
//        undo:          node node_modules/tsx/dist/cli.mjs scripts/switch-template.ts --restore <backup file>
import { parseArgs } from "node:util";

let v: Record<string, string | boolean | undefined>;
try { v = parseArgs({ options: { tenant: { type: "string" }, site: { type: "string" }, template: { type: "string" }, "source-app": { type: "string" }, "review-origin": { type: "string" }, apply: { type: "boolean" }, "backup-dir": { type: "string" }, restore: { type: "string" } }, strict: true }).values; }
catch (e) { console.error("ERROR: " + (e as Error).message); process.exit(2); }
if (!v.restore && !(v.tenant && v.site && v.template)) { console.error("usage: --tenant <id> --site <id> --template <name> [--source-app <id>] [--review-origin <origin>] [--apply --backup-dir <folder>] | --restore <file>"); process.exit(2); }
const { switchTemplate, restoreSite } = await import("../src/template-switch.js");
try {
  if (v.restore) { await restoreSite(String(v.restore)); console.log("restored"); }
  else console.log(JSON.stringify(await switchTemplate({ tenantId: String(v.tenant), siteId: String(v.site), template: String(v.template), sourceAppId: v["source-app"] as string | undefined, reviewOrigin: v["review-origin"] as string | undefined, apply: v.apply === true, backupDir: v["backup-dir"] as string | undefined }), null, 2));
} catch (e) { console.error(`ERROR: ${(e as Error).message}`); process.exit(1); }
