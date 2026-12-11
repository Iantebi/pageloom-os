// Builds dist/ from the copied sections in source/ (real client content: ignored by git, see README.md):
//   1. server-renders the same React sections the live page uses (interactive parts are stubbed, see STUBS below),
//   2. adds the PageLoom marks (data-pl) by exact string replacement - every replacement must match EXACTLY once, so a changed source fails loudly,
//   3. compiles the original Tailwind config + index.css, 4. copies the shared connector.
// usage (from this folder):  npm install   then   node build.mjs
import { build } from "esbuild";
import { cpSync, copyFileSync, mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const src = path.join(here, "source", "src");
if (!existsSync(src)) { console.error("source/ is missing: copy the sections from the private backup first (see README.md)"); process.exit(2); }
mkdirSync(path.join(here, ".build"), { recursive: true }); mkdirSync(path.join(here, "dist"), { recursive: true });

const STUBS = {
  "@/components/ui/image": `import React from "react"; export const Image = ({ src, alt = "", className, loading }) => React.createElement("img", { src, alt, className, loading });`,
  "@/components/site/Reveal": `import React from "react"; export default function Reveal({ children, className, as: Tag = "div" }) { return React.createElement(Tag, { className: ["reveal is-visible", className].filter(Boolean).join(" ") }, children); }`,
  "@tanstack/react-start": `export const useServerFn = f => f;`,
  "@/lib/server-fns": `export const submitEnquiry = () => {};`,
  "@tanstack/react-router": `import React from "react"; export const Link = ({ to, href, children, ...p }) => React.createElement("a", { href: to ?? href, ...p }, children);`,
};
const entry = `
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import DearHero from "@/components/dear/DearHero"; import DearProblem from "@/components/dear/DearProblem"; import DearOffer from "@/components/dear/DearOffer";
import DearGallery from "@/components/dear/DearGallery"; import DearProcess from "@/components/dear/DearProcess"; import DearTestimonials from "@/components/dear/DearTestimonials";
import DearWhy from "@/components/dear/DearWhy"; import DearFaq from "@/components/dear/DearFaq"; import DearContact from "@/components/dear/DearContact";
import DearFooter from "@/components/dear/DearFooter"; import DearMobileBar from "@/components/dear/DearMobileBar";
const h = React.createElement;
export const html = renderToStaticMarkup(h("div", { dir: "rtl", lang: "he", className: "dear-page min-h-screen bg-[hsl(var(--background))] pb-20 lg:pb-0" },
  h("a", { href: "#main", className: "sr-only focus:not-sr-only focus:absolute focus:end-3 focus:top-3 focus:z-50 focus:bg-[hsl(var(--cherry))] focus:px-4 focus:py-2 focus:text-[hsl(var(--background))]" }, "דילוג לתוכן"),
  h("main", { id: "main" }, h(DearHero), h(DearProblem), h(DearOffer), h(DearGallery), h(DearProcess), h(DearTestimonials), h(DearWhy), h(DearFaq), h(DearContact)),
  h(DearFooter), h(DearMobileBar)));
`;
const bundle = async (contents, outName, { sentState = false } = {}) => {
  await build({
    stdin: { contents, resolveDir: here, loader: "jsx" }, bundle: true, format: "esm", platform: "node", jsx: "automatic", outfile: path.join(here, ".build", outName), logLevel: "error", banner: { js: "import { createRequire as __cr } from \"node:module\"; const require = __cr(import.meta.url);" },
    plugins: [{ name: "stubs", setup(b) {
      b.onResolve({ filter: /.*/ }, a => {
        // sentState: renders the form's own "sent" branch (state "idle" -> "sent") so the thank-you markup comes from the real source, not a copy
        if (sentState && a.path === "react" && /DearEnquiryForm\.jsx$/.test(a.importer)) return { path: "react-sent", namespace: "stub" };
        if (STUBS[a.path]) return { path: a.path, namespace: "stub" };
        if (a.path.startsWith("@/")) return { path: path.join(src, a.path.slice(2)) + (/\.\w+$/.test(a.path) ? "" : (existsSync(path.join(src, a.path.slice(2) + ".js")) ? ".js" : ".jsx")) };
      });
      b.onLoad({ filter: /.*/, namespace: "stub" }, a => ({ contents: a.path === "react-sent" ? `export const useState = init => [init === "idle" ? "sent" : init, () => {}];` : STUBS[a.path], loader: "jsx", resolveDir: here }));
    } }],
  });
  return import(pathToFileURL(path.join(here, ".build", outName)).href + "?t=" + Date.now());
};
await bundle(entry, "render.mjs");
let { html } = await import(pathToFileURL(path.join(here, ".build", "render.mjs")).href + "?t=" + Date.now());
const sentEntry = `import React from "react"; import { renderToStaticMarkup } from "react-dom/server"; import F from "@/components/dear/DearEnquiryForm"; export const html = renderToStaticMarkup(React.createElement(F));`;
const sentHtml = (await bundle(sentEntry, "render-sent.mjs", { sentState: true })).html;

// --- PageLoom marks: exact, once each. The five editable places; nothing else gets a mark. ---
const once = (from, to) => { const n = html.split(from).length - 1; if (n !== 1) { console.error(`mark failed (${n} matches, need 1): ${from.slice(0, 80)}`); process.exit(1); } html = html.replace(from, () => to); };
once(/<h1 class="[^"]*">/.exec(html)?.[0] + "החיים רועשים<", /<h1 class="[^"]*">/.exec(html)[0] + `<span data-pl="headline">החיים רועשים</span><`);
once('<p class="mt-6 max-w-[36rem] ', '<p data-pl="subtitle" class="mt-6 max-w-[36rem] ');
once(/<img src="[^"]*" alt="שולחן יצירה לאור נרות/.exec(html)?.[0] ?? "<<no hero img>>", /<img src="[^"]*" alt="שולחן יצירה לאור נרות/.exec(html)?.[0].replace("<img ", "<img data-pl=\"hero\" ") ?? "");
once('<p>מתנות שנקנות', '<p data-pl="aboutText">מתנות שנקנות');
once('לקבלת הצעת מחיר<svg', '<span data-pl-label-for="ctaText">לקבלת הצעת מחיר</span><svg');

// --- enquiry form: the original markup stays; form.js (shared logic, no client content) wires it to the portal ---
once(/<form [^>]*>/.exec(html)?.[0] ?? "<<no form>>", (/<form [^>]*>/.exec(html)?.[0] ?? "").replace("<form ", "<form data-pl-form=\"enquiry\" "));
once(/<button type="submit"/.exec(html)?.[0] ?? "<<no button>>", "<label for=\"dear-consent\" class=\"mt-5 flex items-start gap-3 text-[0.85rem] leading-relaxed text-[hsl(var(--umber))]/70\"><input id=\"dear-consent\" type=\"checkbox\" required aria-required=\"true\" class=\"mt-1 h-4 w-4 shrink-0 accent-[hsl(var(--cherry))]\"><span>אני מאשרת שהפרטים שאמלא יישמרו לצורך מענה לפנייה בלבד. <span aria-hidden=\"true\">*</span></span></label><p role=\"alert\" data-pl-form-error hidden class=\"mt-4 text-[0.9rem] leading-relaxed text-[hsl(var(--destructive))]\"></p><button type=\"submit\"");
if (!/role="status"/.test(sentHtml) || !/<h3 /.test(sentHtml)) { console.error("sent-state markup not found"); process.exit(1); }
html += `<template id="pl-enquiry-sent">${sentHtml}</template>`;

// --- images: the fixed pictures are our own static files (assets/img, made by fetch-images.mjs); no client-host URL may remain ---
const imgMapFile = path.join(here, "assets", "image-map.json");
if (!existsSync(imgMapFile)) { console.error("assets/ missing: run node fetch-images.mjs first"); process.exit(2); }
for (const [from, to] of Object.entries(JSON.parse(readFileSync(imgMapFile, "utf8")))) { const n = html.split(from).length - 1; if (n < 1) { console.error("image not used any more: " + to); process.exit(1); } html = html.split(from).join(to); }
const left = html.match(/https?:\/\/[^"\s]*(base44|cloudfront)[^"\s]*/g); if (left) { console.error("external client-host URLs remain:", [...new Set(left)].length); process.exit(1); }

const page = `<!doctype html>
<html lang="he" dir="rtl" data-pl-api="__API_ORIGIN__" data-pl-site="">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>DEAR•RA•MONA | יומני עור בעבודת יד, סדנאות יצירת יומן ואירועים פרטיים</title>
<meta name="description" content="יומני עור בהתאמה אישית בעבודת יד, סדנאות יצירת יומן אינטימיות ואירועים פרטיים בתל אביב ובמרכז.">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Cormorant+Garamond:ital,wght@0,300;0,400;0,500;0,600;1,300;1,400&family=Lora:ital,wght@0,400;0,500;1,400&family=Jost:wght@300;400;500&display=swap">
<link rel="stylesheet" href="style.css">
</head>
<body>
${html}
<script type="module" src="pageloom-connect.js"></script>
<script type="module" src="form.js"></script>
</body>
</html>
`;
writeFileSync(path.join(here, "dist", "index.html"), page);
cpSync(path.join(here, "assets", "img"), path.join(here, "dist", "img"), { recursive: true });
copyFileSync(path.join(here, "..", "landing-basic", "pageloom-connect.js"), path.join(here, "dist", "pageloom-connect.js"));
copyFileSync(path.join(here, "form.js"), path.join(here, "dist", "form.js"));
execFileSync(process.execPath, [path.join(here, "node_modules", "tailwindcss", "lib", "cli.js"), "-c", path.join(here, "source", "tailwind.config.js"), "-i", path.join(src, "index.css"), "-o", path.join(here, "dist", "style.css"), "--content", path.join(here, "dist", "index.html"), "--minify"], { cwd: here, stdio: "inherit" });
console.log(`built dist/: index.html ${page.length} bytes, marks: headline subtitle hero aboutText ctaText`);
