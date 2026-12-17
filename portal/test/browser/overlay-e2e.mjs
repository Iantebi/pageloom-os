// Browser regression check for the visual review overlay (feedback/overlay.js). NOT part of `npm test` (needs a browser).
// Prereq: the local demo is running (run-demo.ps1 / `firebase emulators:exec ... src/dev-server.ts`); dummy data and emulators only.
// Run:  node test/browser/overlay-e2e.mjs   (Playwright must be resolvable; PW_MODULE may point at it.)
// Covers: armed on arrival (no extra toggle), pick -> note -> autosave -> submit (round 1), staff opens round 2, client submits round 2,
// plus a generic <div>/<span> page (app-builder style) where a clicked leaf must be selectable.
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PW_MODULE || "playwright");
const API = process.env.API ?? "http://127.0.0.1:8787", SITE = process.env.SITE ?? "http://127.0.0.1:8788", AUTH = process.env.AUTH ?? "127.0.0.1:9199";
const FB = `${API}/api/tenants/tA/sites/main/feedback`;
let failed = 0; const ok = (c, m) => { console.log(`${c ? "PASS" : "FAIL"}  ${m}`); if (!c) failed++; };
const signIn = async e => (await (await fetch(`http://${AUTH}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: e, password: "Dummy-pass-123!", returnSecureToken: true }) })).json()).idToken;
const call = async (tok, m, u, b) => { const r = await fetch(u, { method: m, headers: { authorization: `Bearer ${tok}`, "content-type": "application/json", origin: SITE }, body: b ? JSON.stringify(b) : undefined }); return { s: r.status, j: await r.json().catch(() => ({})) }; };
const resolveAll = async (tok, n) => { for (const i of (await call(tok, "GET", `${FB}/rounds/${n}/items`)).j.data.items) await call(tok, "PUT", `${FB}/rounds/${n}/items/${i.id}/status`, { status: "done" }); };
const mint = async () => { const r = await call(await signIn("clienta@example.test"), "POST", `${FB}/review-session`, { origin: SITE }); if (r.s !== 201 && r.s !== 200) throw new Error("mint " + r.s); return r.j.data.token; };

const browser = await chromium.launch();
async function round(tag, path, selector, note) {
  const ctx = await browser.newContext(), p = await ctx.newPage(), errs = []; p.on("pageerror", e => errs.push(e.message));
  // test-only: the overlay's shadow root is closed on purpose; open it here so the test can type into the editor
  await ctx.addInitScript(() => { const a = Element.prototype.attachShadow; Element.prototype.attachShadow = function (i) { return a.call(this, { ...i, mode: "open" }); }; });
  await p.goto(`${SITE}${path}#pl-review=${await mint()}`); await p.waitForTimeout(1200);
  await p.click(selector); await p.waitForTimeout(500);
  const lay = () => p.evaluate(sel => { const pn = document.querySelector("[data-pl-overlay]").shadowRoot.querySelector(".panel").getBoundingClientRect(), t = document.querySelector(sel).getBoundingClientRect(), W = innerWidth; return { pl: pn.left, pr: pn.right, tl: t.left, tr: t.right, tt: t.top, tb: t.bottom, W, H: innerHeight, lang: document.documentElement.lang }; }, selector);
  const L0 = await lay();
  await p.locator("[data-pl-overlay] textarea").first().fill(note); await p.waitForTimeout(1300);
  ok(errs.length === 0, `${tag}: no page errors ${errs.join(";")}`);
  return { ctx, p, L0, lay };
}
const visible = l => l.tb > 0 && l.tt < l.H && (l.tr <= l.pl || l.tl >= l.pr); // element in view and not under the panel
try {
  const staff = await signIn("admin@example.test"), client = await signIn("clienta@example.test");
  // generic-div page: selection works with no toggle press
  const g = await round("divs page", "/review-divs/", ".t", "generic note"); 
  let r = await call(client, "GET", `${FB}/rounds/1/items`);
  ok(r.s === 200 && r.j.data.items.some(i => i.locator.tag === "div" && i.comment === "generic note"), "divs page: a clicked <div> headline became a saved note (armed on arrival, leaf selectable)");
  ok(g.L0.lang !== "he" && g.L0.pr >= g.L0.W - 1 && visible(g.L0), `divs page (lang=${g.L0.lang}): panel on the right, selected element visible`);
  await g.ctx.close();
  // hero with a CSS background image and an empty overlay div on top: the picture itself must be selectable and carry a note
  const bg = await round("bg hero", "/review-bg/", "#hero", "hero picture note");
  r = await call(client, "GET", `${FB}/rounds/1/items`);
  ok(r.j.data.items.some(i => i.comment === "hero picture note" && /hero-bg\.svg$/.test(i.locator.imageSrc || "")), "bg hero: the CSS background picture became a saved note with its image reference");
  ok(await bg.p.evaluate(() => document.documentElement.style.marginLeft === "380px"), "desktop: the site is narrowed to leave room for the panel (Hebrew: left)");
  await bg.ctx.close();
  // a picture with pointer-events:none under an empty decorative layer is still selectable, as the <img> itself
  const hand = await round("covered img", "/review-bg/", "#hand", "hand picture note");
  r = await call(client, "GET", `${FB}/rounds/1/items`);
  ok(r.j.data.items.some(i => i.comment === "hand picture note" && i.locator.tag === "img" && /hero-bg\.svg$/.test(i.locator.imageSrc || "")), "covered img: the picture itself (not the frame/heading) carries the note");
  await hand.ctx.close();
  // round 1 on the demo page: pick, write, submit
  const a = await round("round 1", "/review/", '[data-pl-id="hero-title"]', "round one note");
  r = await call(client, "GET", `${FB}/rounds/1/items`);
  ok(r.j.data.items.some(i => i.comment === "round one note"), "round 1: note saved on the server");
  r = await call(client, "POST", `${FB}/rounds/1/submit`); ok(r.s === 201 || r.s === 200, `round 1: client submits (${r.s})`);
  ok(a.L0.lang === "he" && a.L0.pl <= 1 && visible(a.L0), "Hebrew page: panel on the LEFT, selected element visible and not covered");
  await a.p.evaluate(() => { document.documentElement.lang = "en"; }); await a.p.waitForTimeout(400);
  const en = await a.lay(); ok(en.pr >= en.W - 1, "switching the page to English moves the panel to the right");
  await a.p.evaluate(() => { document.documentElement.lang = "he"; }); await a.p.waitForTimeout(400);
  const he2 = await a.lay(); ok(he2.pl <= 1 && visible(he2), "switching back to Hebrew moves the panel to the left; element still visible");
  await a.ctx.close();
  r = await call(client, "POST", `${FB}/rounds`, { siteVersion: "v2" }); ok(r.s === 403, "client cannot open a round (owner opens every round)");
  await resolveAll(staff, 1); r = await call(staff, "POST", `${FB}/rounds/1/complete`); ok(r.s === 201 || r.s === 200, `round 1: staff completes (${r.s})`);
  r = await call(staff, "POST", `${FB}/rounds`, { siteVersion: "demo-v2" }); ok(r.s === 201, `round 2: staff opens (${r.s})`);
  const b = await round("round 2", "/review/", "#about p", "round two note");
  r = await call(client, "GET", `${FB}/rounds/2/items`); ok(r.j.data.items.some(i => i.comment === "round two note"), "round 2: note saved on the server");
  r = await call(client, "POST", `${FB}/rounds/2/submit`); ok(r.s === 201 || r.s === 200, `round 2: client submits (${r.s})`);
  await b.ctx.close();
  await resolveAll(staff, 2); r = await call(staff, "POST", `${FB}/rounds/2/complete`); await call(staff, "POST", `${FB}/rounds`, { siteVersion: "demo-v3" }).then(x => ok(x.s >= 400, `a third round is refused (${x.s})`));
} finally { await browser.close(); }
process.exit(failed ? 1 : 0);
