// Local demo server: emulators + DUMMY data only (refuses non-demo projects via firebase.ts).
import { auth, db } from "./firebase.js";
import { createApp } from "./app.js";
import { openRound } from "./feedback.js";
import { mintReviewSession } from "./review-session.js";
import { registerPublicSite } from "./public-site.js";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { MemoryStore, testMarkerScanner } from "./storage.js";
import type { Member, Schema } from "./types.js";

const area = (he: string, en: string) => ({ he, en });
const schema: Schema = {
  headline: { type: "text", maxLength: 60, required: true, clientEditable: true, label: area("כותרת ראשית", "Main headline"), help: area("הכותרת הגדולה בראש הדף. עדיף משפט קצר וברור.", "The big title at the top of the page."), group: area("אזור פתיחה", "Opening area"), previewRole: "hero-title" },
  subtitle: { type: "text", maxLength: 120, clientEditable: true, label: area("כותרת משנה", "Subheadline"), group: area("אזור פתיחה", "Opening area"), previewRole: "hero-subtitle" },
  hero: { type: "image", maxLength: 0, clientEditable: true, label: area("תמונה ראשית", "Main image"), group: area("אזור פתיחה", "Opening area"), previewRole: "hero-image" },
  ctaText: { type: "text", maxLength: 30, clientEditable: true, label: area("טקסט הכפתור", "Button text"), group: area("אזור פתיחה", "Opening area"), previewRole: "hero-cta-text" },
  cta: { type: "link", maxLength: 200, clientEditable: true, label: area("קישור לכפתור", "Button link"), group: area("אזור פתיחה", "Opening area"), previewRole: "hero-cta" },
  aboutText: { type: "text", maxLength: 400, clientEditable: true, label: area("טקסט על העסק", "About text"), help: area("כמה משפטים על העסק שלך.", "A few sentences about your business."), group: area("אזור אודות", "About area") },
  seoTitle: { type: "text", maxLength: 70, clientEditable: false, label: area("כותרת SEO", "SEO title"), group: area("הגדרות מתקדמות", "Advanced"), previewRole: "none" },
};
const DEMO_PUBLIC_IDS: Record<string, string> = { tA: "demo-public-site-a-0000000000000", tB: "demo-public-site-b-0000000000000", tC: "demo-public-site-c-0000000000000" };
for (const [id, name] of [["tA", "מספרת דמו א׳"], ["tB", "מסעדת דמו ב׳"], ["tC", "סטודיו דמו ג׳"]] as const) {
  await db.doc(`tenants/${id}`).set({ name, status: "active" });
  await db.doc(`tenants/${id}/sites/main`).set({ schema });
  await registerPublicSite(id, "main", DEMO_PUBLIC_IDS[id]); // fixed dummy public ids so the demo landing page can find its site
  await db.doc(`tenants/${id}/sites/main`).set({ allowedOrigins: [`http://127.0.0.1:${process.env.PORTAL_SITE_PORT ?? 8788}`] }, { merge: true }); // the demo client site may post enquiries
}
const users: [string, Member][] = [
  ["owner", { role: "owner", tenantIds: [] }], ["admin", { role: "admin", tenantIds: ["tA", "tB"] }],
  ["clienta", { role: "client", tenantIds: ["tA"] }], ["clientb", { role: "client", tenantIds: ["tB"] }], ["clientc", { role: "client", tenantIds: ["tC"] }],
];
for (const [name, m] of users) { const u = await auth.createUser({ email: `${name}@example.test`, password: "Dummy-pass-123!", emailVerified: true }); await db.doc(`members/${u.uid}`).set(m); }
// Visual-review demo: an OPEN round 1 for tA (dummy data) and a review link for the dummy client, printed below.
const staff = { uid: "seed", role: "admin" as const, member: users[1]![1], mfaOk: true };
await openRound("tA", "main", staff, { siteVersion: "demo-v1" });
const clientA = (await auth.getUserByEmail("clienta@example.test")).uid;
await db.doc("tenants/tA").update({ feedbackApprovers: [clientA] }); // demo: the dummy client may approve (in real use only the owner designates approvers)
const review = await mintReviewSession("tA", "main", { uid: clientA, role: "client", member: users[2]![1], mfaOk: true }, { origin: `http://127.0.0.1:${process.env.PORTAL_SITE_PORT ?? 8788}` });
const port = Number(process.env.PORTAL_PORT ?? 8787);
// Demo "client site" on a DIFFERENT origin (like a real client domain): a static landing page that reads published content only.
const sitePort = Number(process.env.PORTAL_SITE_PORT ?? 8788), apiOrigin = `http://127.0.0.1:${port}`;
createServer(async (req, res) => {
  const u = new URL(req.url ?? "/", "http://x");
  // The PageLoom template copy (design file + connector), served from this "client domain" with the portal origin injected.
  if (u.pathname === "/template/" || u.pathname === "/template/pageloom-connect.js") {
    const isJs = u.pathname.endsWith(".js"), file = isJs ? "pageloom-connect.js" : "index.html";
    const body = (await readFile(new URL(`../templates/landing-basic/${file}`, import.meta.url), "utf8")).replace("__API_ORIGIN__", apiOrigin);
    res.writeHead(200, { "Content-Type": isJs ? "text/javascript; charset=utf-8" : "text/html; charset=utf-8", "Cache-Control": "no-store" }).end(body); return;
  }
  // The DEAR•RA•MONA template copy (built locally into the git-ignored templates/dear-ra-mona/dist, see its README).
  const dear = /^\/dear\/(|index\.html|style\.css|pageloom-connect\.js|form\.js|img\/[A-Za-z0-9]+\.webp)$/.exec(u.pathname);
  if (dear) {
    const file = dear[1] || "index.html";
    if (file.startsWith("img/")) { try { res.writeHead(200, { "Content-Type": "image/webp", "Cache-Control": "no-store" }).end(await readFile(new URL(`../templates/dear-ra-mona/dist/${file}`, import.meta.url))); } catch { res.writeHead(404).end(); } return; }
    const type = file.endsWith(".css") ? "text/css" : file.endsWith(".js") ? "text/javascript" : "text/html";
    try { res.writeHead(200, { "Content-Type": `${type}; charset=utf-8`, "Cache-Control": "no-store" }).end((await readFile(new URL(`../templates/dear-ra-mona/dist/${file}`, import.meta.url), "utf8")).replace("__API_ORIGIN__", apiOrigin)); }
    catch { res.writeHead(404).end("build the template first: templates/dear-ra-mona/README.md"); }
    return;
  }
  // Dummy page for the visual-review overlay: a different origin from the portal, like a real client domain.
  if (u.pathname === "/hero-bg.svg") { res.writeHead(200, { "Content-Type": "image/svg+xml" }).end(await readFile(new URL("../demo-site/hero-bg.svg", import.meta.url))); return; }
  if (u.pathname === "/review/" || u.pathname === "/review-en/" || u.pathname === "/review-divs/" || u.pathname === "/review-bg/") {
    const html = (await readFile(new URL(u.pathname === "/review/" ? "../demo-site/review.html" : u.pathname === "/review-divs/" ? "../demo-site/review-divs.html" : u.pathname === "/review-bg/" ? "../demo-site/review-bg.html" : "../demo-site/review-en.html", import.meta.url), "utf8")).replace(/__API_ORIGIN__/g, apiOrigin);
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" }).end(html); return;
  }
  if (u.pathname !== "/" && u.pathname !== "/index.html") { res.writeHead(404).end(); return; }
  const html = (await readFile(new URL("../demo-site/index.html", import.meta.url), "utf8")).replace("__API_ORIGIN__", apiOrigin).replace("__DEFAULT_SITE__", DEMO_PUBLIC_IDS.tA!);
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" }).end(html);
}).listen(sitePort, "127.0.0.1", () => console.log(`DEMO CLIENT SITE http://127.0.0.1:${sitePort}/?site=${DEMO_PUBLIC_IDS.tA}  (B: ${DEMO_PUBLIC_IDS.tB})`));
console.log(`REVIEW DEMO (dummy data): http://127.0.0.1:${sitePort}/review/#pl-review=${review.code}  (opens once, within 2 minutes)`);
createApp({ store: new MemoryStore(), scanner: testMarkerScanner, devLogin: false, mfaMode: process.env.PORTAL_DEV_MFA === "staff" ? "staff" : "off" /* demo default: off; set PORTAL_DEV_MFA=staff to see the enrollment screen */, webAuth: { apiKey: "demo-api-key", authDomain: "localhost", projectId: "demo-pageloom-portal", emulatorHost: process.env.FIREBASE_AUTH_EMULATOR_HOST } }).listen(port, "127.0.0.1", () => console.log(`PORTAL DEMO http://127.0.0.1:${port}  (dummy users: owner|admin|clienta|clientb|clientc @example.test / Dummy-pass-123!)`));
