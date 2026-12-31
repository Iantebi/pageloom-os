// Real-browser check that review notes survive a lost connection, a closed browser and lost answers. NOT part of `npm test`.
// No Playwright: it drives an installed Chromium browser (Edge/Chrome) over the DevTools protocol. Emulators and dummy data only.
// Run (from portal/): firebase emulators:exec --only auth,firestore,storage --project demo-pageloom-portal "node test/browser/recovery-e2e.mjs"
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const API = "http://127.0.0.1:8787", SITE = "http://127.0.0.1:8788", FB = `${API}/api/tenants/tA/sites/main/feedback`;
const BROWSER = process.env.BROWSER_BIN ?? ["C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Google/Chrome/Application/chrome.exe", "/usr/bin/google-chrome", "/usr/bin/chromium"].find(existsSync);
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failed = 0; const ok = (c, m) => { console.log(`${c ? "PASS" : "FAIL"}  ${m}`); if (!c) failed++; };
const until = async (fn, what, ms = 12000) => { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() > end) throw new Error("timed out: " + what); await sleep(200); } };

const server = spawn(process.execPath, ["node_modules/tsx/dist/cli.mjs", "src/dev-server.ts"], { env: { ...process.env, GCLOUD_PROJECT: "demo-pageloom-portal" }, stdio: ["ignore", "pipe", "inherit"] });
await new Promise((res, rej) => { server.stdout.on("data", d => { if (String(d).includes("PORTAL DEMO")) res(); }); server.on("exit", c => rej(new Error("dev server exited " + c))); });

const signIn = async e => (await (await fetch(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: e, password: "Dummy-pass-123!", returnSecureToken: true }) })).json()).idToken;
const client = await signIn("clienta@example.test");
const call = async (m, u, b) => { const r = await fetch(u, { method: m, headers: { authorization: `Bearer ${client}`, "content-type": "application/json", origin: SITE }, body: b ? JSON.stringify(b) : undefined }); return { s: r.status, j: await r.json().catch(() => ({})) }; };
const notes = async () => (await call("GET", `${FB}/rounds/1/items`)).j.data.items;
const withText = async t => (await notes()).filter(i => i.comment === t);
const roundStatus = async () => (await call("GET", `${FB}/rounds/1/items`)).j.data.round.status;

const profile = mkdtempSync(join(tmpdir(), "pl-e2e-"));
let current, proc, ws, seq = 0; const waiting = new Map(), listeners = [];
const send = (method, params = {}, sessionId) => new Promise((res, rej) => { const id = ++seq; waiting.set(id, { res, rej, method }); ws.send(JSON.stringify({ id, method, params, sessionId })); });
async function startBrowser() {
  rmSync(join(profile, "DevToolsActivePort"), { force: true });
  proc = spawn(BROWSER, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--window-size=1280,900", ...(process.env.CI ? ["--no-sandbox"] : []), "about:blank"], { stdio: "ignore" });
  const [port, path] = await until(async () => { const l = readFileSync(join(profile, "DevToolsActivePort"), "utf8").trim().split("\n"); return l.length === 2 && l; }, "browser start", 20000);
  ws = new WebSocket(`ws://127.0.0.1:${port}${path}`);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id) { const w = waiting.get(m.id); waiting.delete(m.id); if (w) m.error ? w.rej(new Error(w.method + ": " + m.error.message)) : w.res(m.result); } else listeners.forEach(l => l(m)); };
}
async function closeBrowser() { const gone = new Promise(r => proc.once("exit", r)); send("Browser.close").catch(() => {}); await gone; ws.close(); }

/** A tab on the review page, opened the way the Portal opens it: with a one-time code. */
async function openReview() {
  const { targetId } = await send("Target.createTarget", { url: "about:blank" }), { sessionId: s } = await send("Target.attachToTarget", { targetId, flatten: true });
  for (const d of ["Page", "Runtime", "Network"]) await send(`${d}.enable`, {}, s);
  // test-only: the overlay's shadow root is closed on purpose; open it so the test can use the editor
  await send("Page.addScriptToEvaluateOnNewDocument", { source: "{const a=Element.prototype.attachShadow;Element.prototype.attachShadow=function(i){return a.call(this,{...i,mode:'open'})}}" }, s);
  const code = (await call("POST", `${FB}/review-session`, { origin: SITE })).j.data.code;
  await send("Page.navigate", { url: `${SITE}/review/#pl-review=${code}` }, s);
  const js = async expression => { const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, s); if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + " " + expression.slice(0, 80)); return r.result.value; };
  const R = "document.querySelector('[data-pl-overlay]').shadowRoot";
  await until(() => js(`!!(document.querySelector('[data-pl-overlay]') && ${R}.querySelector('.panel'))`), "overlay");
  const tab = {
    s, js, targetId,
    text: () => js(`(${R}.querySelector(".panel")||${R}).textContent`),
    debug: () => js(`JSON.stringify([navigator.onLine,(${R}.querySelector("[role=status]")||{}).textContent,(${R}.querySelector("textarea")||{}).value])`),
    async pick(selector) {
      const p = await js(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();return {x:r.left+Math.min(20,r.width/2),y:r.top+r.height/2}})()`);
      for (const type of ["mousePressed", "mouseReleased"]) await send("Input.dispatchMouseEvent", { type, x: p.x, y: p.y, button: "left", clickCount: 1 }, s);
      await until(() => js(`!!${R}.querySelector('textarea')`), "editor for " + selector);
    },
    type: v => js(`(()=>{const t=${R}.querySelector('textarea');t.value=${JSON.stringify(v)};t.dispatchEvent(new Event('input'))})()`),
    press: label => js(`(()=>{const b=[...${R}.querySelectorAll('button')].filter(b=>b.textContent===${JSON.stringify(label)}).pop(); // the panel header has a close button too
    if(!b)throw new Error('no button');b.click()})()`),
    image: () => js(`(()=>{const bin=atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==');const f=new File([Uint8Array.from(bin,c=>c.charCodeAt(0))],'a.png',{type:'image/png'});const d=new DataTransfer();d.items.add(f);const i=${R}.querySelector('input[type=file]');i.files=d.files;i.dispatchEvent(new Event('change'))})()`),
    offline: off => send("Network.emulateNetworkConditions", { offline: off, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }, s),
  };
  return current = tab;
}

try {
  await startBrowser();
  let tab = await openReview();
  await tab.pick('[data-pl-id="hero-title"]'); await tab.type("alpha ");
  await until(async () => (await withText("alpha")).length === 1, "first save");
  const rev = (await withText("alpha"))[0].revision; await sleep(3000);
  ok((await withText("alpha"))[0].revision === rev, `trailing space: saved once, no save loop (revision ${rev})`);

  await tab.offline(true); await tab.type("alpha edited offline");
  await until(async () => (await tab.text()).includes("אין חיבור"), "offline notice");
  ok(true, "offline: the reviewer is told the text is kept and will be sent later");
  await tab.image();
  await until(async () => (await tab.text()).includes("התמונה עדיין לא עלתה"), "image waiting notice");
  await tab.press("סגירה"); await sleep(500); await tab.press("שליחת הסבב לצוות"); await sleep(500);
  ok((await tab.text()).includes("התמונה עדיין לא עלתה") && !(await tab.text()).includes("לאחר השליחה"), "offline: submit is blocked while an image is waiting");
  await tab.offline(false);
  await until(async () => (await withText("alpha edited offline"))[0]?.attachments?.length === 1, "text and image after reconnect", 20000);
  ok((await notes()).length === 1, "reconnect: text and image arrived, on the same single note");

  await tab.offline(true); await tab.pick('[data-pl-id="hero-cta"]'); await tab.type("beta written offline"); await sleep(1500);
  ok((await withText("beta written offline")).length === 0, "offline: the new note has not reached the server");
  // leave the page while still offline (closing it outright would end the network emulation first and let it send)
  let warned = false;
  listeners.push(m => { if (m.method === "Page.javascriptDialogOpening" && m.sessionId === tab.s) { warned = m.params.type === "beforeunload"; send("Page.handleJavaScriptDialog", { accept: true }, tab.s).catch(() => {}); } });
  await send("Page.navigate", { url: "about:blank" }, tab.s); await sleep(800);
  ok(warned, "leaving with unsent work asks the reviewer first");
  await closeBrowser(); ok((await withText("beta written offline")).length === 0, "browser closed while offline: nothing had reached the server");
  await startBrowser(); tab = await openReview();
  await until(async () => (await withText("beta written offline")).length === 1, "recovery after browser restart", 20000);
  await sleep(6000);
  ok((await withText("beta written offline")).length === 1, "reopened browser: the unsent note was recovered exactly once");

  // the server saves a new note but the answer never arrives
  let drop = 1;
  listeners.push(m => { if (m.method === "Fetch.requestPaused" && m.sessionId === tab.s) { const lose = m.params.request.method === "POST" && drop-- > 0; send(lose ? "Fetch.failRequest" : "Fetch.continueRequest", { requestId: m.params.requestId, ...(lose ? { errorReason: "ConnectionReset" } : {}) }, tab.s).catch(() => {}); } });
  await send("Fetch.enable", { patterns: [{ urlPattern: "*/rounds/1/items", requestStage: "Response" }] }, tab.s);
  await tab.pick('[data-pl-id="site-title"]'); await tab.type("gamma lost answer");
  await until(async () => (await withText("gamma lost answer")).length === 1, "gamma saved"); await sleep(7000);
  ok(drop <= 0 && (await withText("gamma lost answer")).length === 1, "lost answer: the retry did not create a second note");
  await send("Fetch.disable", {}, tab.s);

  await tab.press("סגירה"); await tab.pick("#about p"); await tab.type("delete me at once"); await tab.press("מחיקה"); await sleep(7000);
  ok((await withText("delete me at once")).length === 0, "delete within the autosave delay: the note stays deleted");

  const g = (await withText("gamma lost answer"))[0];
  await call("PUT", `${FB}/rounds/1/items/${g.id}`, { type: g.type, locator: g.locator, comment: "changed in another window", attachments: [], expectedRevision: g.revision });
  await tab.js(`(()=>{const b=[...document.querySelector('[data-pl-overlay]').shadowRoot.querySelectorAll('button.it')].find(b=>b.textContent.includes('gamma lost answer'));b.click()})()`);
  await tab.type("changed in this window"); await sleep(4000);
  ok((await withText("changed in another window")).length === 1 && (await withText("changed in this window")).length === 1, "conflict: both texts are kept");
  // the create arrives, its answer is lost, and the reviewer deletes the note before any retry
  drop = 1; await send("Fetch.enable", { patterns: [{ urlPattern: "*/rounds/1/items", requestStage: "Response" }] }, tab.s);
  await tab.pick("footer"); await tab.type("lost then deleted");
  await until(async () => drop <= 0, "answer dropped"); await sleep(300); await tab.press("מחיקה"); await sleep(7000);
  ok((await withText("lost then deleted")).length === 0, "lost answer then delete: the note is gone on the server too");
  await send("Fetch.disable", {}, tab.s);

  // two tabs hold different unsent text for the same note; neither may erase the other
  const other = await openReview();
  const openNote = (t, text) => t.js(`(()=>{const b=[...document.querySelector('[data-pl-overlay]').shadowRoot.querySelectorAll('button.it')].find(b=>b.textContent.includes(${JSON.stringify(text)}));b.click()})()`);
  await openNote(other, "beta written offline"); await openNote(tab, "beta written offline");
  await other.offline(true); await other.type("beta from the second tab"); await sleep(1500);
  await tab.type("beta from the first tab"); await until(async () => (await withText("beta from the first tab")).length === 1, "first tab saved");
  await other.offline(false);
  await until(async () => (await withText("beta from the second tab")).length === 1 && (await withText("beta from the first tab")).length === 1, "both kept", 20000);
  ok(true, "two tabs: both texts of the same note are kept");

  // edited offline while it was deleted elsewhere
  await other.offline(true); await openNote(other, "beta from the second tab"); await other.type("kept after remote delete"); await sleep(1500);
  const doomed = (await withText("beta from the second tab"))[0];
  await call("DELETE", `${FB}/rounds/1/items/${doomed.id}`);
  await other.offline(false);
  await until(async () => (await withText("kept after remote delete")).length === 1, "unsent text of a deleted note", 20000);
  ok(true, "deleted elsewhere while edited offline: the unsent text is kept as a new note");
  // a third tab must not take over the draft of a tab that is still open
  await other.offline(true); await other.pick("#about p"); await other.type("still being written"); await sleep(1500); // no editor was open: the remote deletion closed it
  const third = await openReview(); await sleep(6000);
  ok((await withText("still being written")).length === 0, "another open tab's draft is left to that tab");
  await other.offline(false);
  await until(async () => (await withText("still being written")).length === 1, "owner tab sends its draft", 20000);
  await sleep(6000);
  ok((await withText("still being written")).length === 1, "the draft arrives once");

  // deleted while a save of the same note is on its way
  if (await third.js("!!document.querySelector('[data-pl-overlay]').shadowRoot.querySelector('textarea')")) await third.press("סגירה");
  await third.pick("footer"); await third.type("in flight"); await until(async () => (await withText("in flight")).length === 1, "note saved");
  let held = null;
  listeners.push(m => { if (m.method === "Fetch.requestPaused" && m.sessionId === third.s) { if (m.params.request.method === "PUT" && !held) held = m.params.requestId; else send("Fetch.continueRequest", { requestId: m.params.requestId }, third.s).catch(() => {}); } });
  await send("Fetch.enable", { patterns: [{ urlPattern: "*/rounds/1/items/*", requestStage: "Request" }] }, third.s);
  await third.type("in flight, edited"); await until(async () => held, "save held"); await third.press("מחיקה"); await sleep(2000);
  await send("Fetch.continueRequest", { requestId: held }, third.s); await sleep(6000);
  ok((await withText("in flight")).length === 0, "delete during a save: the note is not recreated");
  await send("Fetch.disable", {}, third.s);

  // a file the scanner refuses is not sent again and again
  const before = (await third.js("performance.getEntriesByType('resource').filter(e=>/\\/attachments$/.test(e.name)).length"));
  await third.pick("#about h2"); await third.type("with a broken image");
  await third.js(`(()=>{const f=new File([new Uint8Array([1,2,3,4])],'bad.png',{type:'image/png'});const d=new DataTransfer();d.items.add(f);const i=document.querySelector('[data-pl-overlay]').shadowRoot.querySelector('input[type=file]');i.files=d.files;i.dispatchEvent(new Event('change'))})()`);
  await sleep(14000);
  const tries = (await third.js("performance.getEntriesByType('resource').filter(e=>/\\/attachments$/.test(e.name)).length")) - before;
  ok(tries === 1, `a refused file is tried once (tries: ${tries})`);
  // deleted while its image was still uploading
  await third.pick('[data-pl-id="hero-cta"]').catch(() => {});
  await third.type("deleted during upload"); await third.image(); await third.press("מחיקה"); await sleep(9000);
  ok((await withText("deleted during upload")).length === 0, "delete during an image upload: the note does not come back");
  // storage full or blocked: the text is still in the tab, and leaving still asks first
  await third.js("Storage.prototype.setItem=()=>{throw new Error('full')}");
  await third.offline(true); await third.pick("#about h2"); await third.type("written with storage blocked"); await sleep(1500);
  ok(await third.js("(()=>{const e=new Event('beforeunload',{cancelable:true});window.dispatchEvent(e);return e.defaultPrevented})()"), "storage blocked and offline: leaving still asks first");
  await third.offline(false); await until(async () => (await withText("written with storage blocked")).length === 1, "sent after reconnect", 40000);
  ok((await withText("written with storage blocked")).length === 1, "storage blocked: the note arrives once");
  // saved, changed, the answer to the change is lost, then changed back: the server must end with what is on screen
  await third.press("סגירה").catch(() => {}); await third.pick("footer"); await third.type("first wording");
  await until(async () => (await withText("first wording")).length === 1, "first wording saved"); await sleep(1500);
  let lose = 1;
  listeners.push(m => { if (m.method === "Fetch.requestPaused" && m.sessionId === third.s) { const drop = m.params.request.method === "PUT" && lose-- > 0; send(drop ? "Fetch.failRequest" : "Fetch.continueRequest", { requestId: m.params.requestId, ...(drop ? { errorReason: "ConnectionReset" } : {}) }, third.s).catch(() => {}); } });
  await send("Fetch.enable", { patterns: [{ urlPattern: "*/rounds/1/items/*", requestStage: "Response" }] }, third.s);
  await third.type("second wording"); await until(async () => lose <= 0, "answer to the change dropped"); await sleep(200);
  await third.type("first wording"); await sleep(9000); await send("Fetch.disable", {}, third.s);
  ok((await withText("first wording")).length === 1 && (await withText("second wording")).length === 0, "changed back after a lost answer: the server holds the wording on screen, once");
  ok(await roundStatus() === "open", "nothing was submitted by any of this");
  // a removal request without words, unsent when the round closes, is shown to the reviewer and not dropped
  await third.press("סגירה").catch(() => {});
  await send("Page.reload", {}, third.s); await sleep(5000); // a fresh page: storage works again
  await third.js(`localStorage.setItem("plfb:tA:main:d-textless", JSON.stringify({type:"remove",locator:{page:"/",tag:"p",textSnapshot:"a paragraph to remove"},comment:"",replacementText:"",attachments:[],at:Date.now(),n:1,revision:0,own:"closed-tab",cid:crypto.randomUUID()}))`);
  await call("POST", `${FB}/rounds/1/submit`, { confirm: true });
  ok(await roundStatus() !== "open", "the round was submitted elsewhere");
  await send("Page.reload", {}, third.s); await sleep(5000);
  ok((await third.js("document.querySelector('[data-pl-overlay]').shadowRoot.textContent")).includes("a paragraph to remove"), "a textless removal that missed the round is shown to the reviewer");
  await closeBrowser();
} catch (e) { console.log("FAIL  " + e.message); failed++; if (current) console.log("DEBUG: " + await current.debug().catch(() => "?"), "PANEL: " + await current.text().catch(() => "?"), "PENDING: " + await current.js("JSON.stringify(localStorage)").catch(() => "?"), "SERVER: " + JSON.stringify((await notes()).map(n => [n.comment, n.revision]))); proc?.kill(); }
finally { server.kill(); try { rmSync(profile, { recursive: true, force: true }); } catch { /* the browser may still be letting go of it */ } }
console.log(failed ? `${failed} FAILED` : "ALL PASSED");
process.exit(failed ? 1 : 0);
