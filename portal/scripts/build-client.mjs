import { build } from "esbuild";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
await build({
  entryPoints: [`${root}client/firebase-entry.js`], outfile: `${root}public/vendor/firebase-auth.js`,
  bundle: true, format: "esm", platform: "browser", target: "es2022", minify: true, legalComments: "none", logLevel: "warning",
});
console.log("built public/vendor/firebase-auth.js");
