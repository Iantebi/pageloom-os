/**
 * Access gate for a static, private copy of a client's site used for review. Nothing of the copy is served without a live Portal review session.
 *
 * How a client gets in: the Portal (signed in) mints a one-time code and opens <gate>/#pl-review=<code>. The fragment never reaches a server, so the
 * gate answers with a small entry page whose script posts the code here. The gate exchanges it at the Portal (once), keeps the session token in an
 * HttpOnly cookie and hands it to the page's tab so the review tool can use it.
 * The gate holds no secret and makes no decision of its own: every request is re-checked with the Portal (cached for a few seconds), so expiry,
 * a disabled member or a removed site address shut the copy too. One gate serves one tenant and one site.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import express, { type Request, type Response } from "express";
import { assertIdentity, IDENTITY_FILE } from "./site-identity.js";

export interface GateOptions {
  portalOrigin: string; publicOrigin: string; tenantId: string; siteId: string; sourceAppId: string; staticDir: string;
  /** How long one positive answer from the Portal is reused. */
  cacheMs?: number;
  /** Entry attempts per address per minute. */
  attemptsPerMinute?: number;
  now?: () => number;
}

const TOKEN = /^plr_([A-Za-z0-9_-]{1,64})\.([A-Za-z0-9_-]{1,40})\.[A-Za-z0-9_-]{20,120}$/;
const CODE = /^plx_([A-Za-z0-9_-]{1,64})\.([A-Za-z0-9_-]{1,40})\.[A-Za-z0-9_-]{20,120}$/;
const MAX_AGE_S = 3600; // the Portal's review sessions last one hour

const exactOrigin = (v: string) => { const u = new URL(v); if (u.origin !== v || (u.protocol !== "https:" && !["127.0.0.1", "localhost"].includes(u.hostname))) throw new Error(`not an https origin: ${v}`); return u; };

export function createGate(o: GateOptions) {
  // Refuses to start unless the copy in staticDir was built for this client, this site and this source app.
  const identity = assertIdentity({ tenantId: o.tenantId, siteId: o.siteId, sourceAppId: o.sourceAppId }, JSON.parse(readFileSync(join(o.staticDir, IDENTITY_FILE), "utf8")));
  const portal = exactOrigin(o.portalOrigin).origin, self = exactOrigin(o.publicOrigin);
  // "__session" is the one cookie name Firebase Hosting forwards to a service behind it, so the gate works with or without Hosting in front.
  const secure = self.protocol === "https:", cookie = "__session";
  const now = o.now ?? Date.now, cacheMs = o.cacheMs ?? 15_000, perMinute = o.attemptsPerMinute ?? 20;
  const good = new Map<string, number>(), hits = new Map<string, { at: number; n: number }>();

  /** true = the Portal accepts this token for this site, false = it refuses, null = it could not be asked (treated as closed). */
  async function check(token: string): Promise<boolean | null> {
    const m = TOKEN.exec(token);
    if (!m || m[1] !== o.tenantId || m[2] !== o.siteId) return false;
    const key = createHash("sha256").update(token).digest("hex");
    if ((good.get(key) ?? 0) > now()) return true;
    good.delete(key);
    try {
      const r = await fetch(`${portal}/api/tenants/${encodeURIComponent(o.tenantId)}/sites/${encodeURIComponent(o.siteId)}/feedback`,
        { headers: { authorization: `Bearer ${token}`, origin: self.origin }, redirect: "error", signal: AbortSignal.timeout(8000) });
      await r.body?.cancel();
      if (r.status === 200) { if (good.size > 1000) good.clear(); good.set(key, now() + cacheMs); return true; }
      return r.status === 401 || r.status === 403 || r.status === 404 ? false : null;
    } catch { return null; }
  }

  const readCookie = (req: Request) => new RegExp(`(?:^|;\\s*)${cookie}=([^;]+)`).exec(req.headers.cookie ?? "")?.[1] ?? "";
  const setCookie = (res: Response, value: string, maxAge: number) => res.append("Set-Cookie", `${cookie}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`);

  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1);
  app.use((_req, res, next) => {
    res.set({ "X-Robots-Tag": "noindex, nofollow, noarchive", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "Cache-Control": "private, no-store",
      "Cross-Origin-Resource-Policy": "same-origin", ...(secure ? { "Strict-Transport-Security": "max-age=63072000; includeSubDomains" } : {}),
      "Content-Security-Policy": [`default-src 'none'`, `script-src 'self' ${portal}`, `style-src 'self' 'unsafe-inline' ${portal} https://fonts.googleapis.com`, `font-src 'self' https://fonts.gstatic.com`,
        `img-src 'self' data: blob: ${portal} https://storage.googleapis.com`, `media-src 'self'`, `connect-src 'self' ${portal} https://storage.googleapis.com`, `base-uri 'none'`, `form-action 'self'`, `frame-ancestors 'none'`].join("; ") });
    next();
  });

  app.get("/robots.txt", (_req, res) => void res.type("text/plain").send("User-agent: *\nDisallow: /\n"));
  app.get("/__gate/entry.js", (_req, res) => void res.type("text/javascript").send(ENTRY_JS));
  app.post("/__gate/session", express.json({ limit: "1kb" }), async (req, res) => {
    if (req.get("origin") !== self.origin) return void res.status(403).end(); // another site cannot plant a session here
    const ip = req.ip ?? "?", h = hits.get(ip);
    if (!h || now() - h.at > 60_000) { if (hits.size > 5000) hits.clear(); hits.set(ip, { at: now(), n: 1 }); }
    else if (++h.n > perMinute) return void res.status(429).end();
    const code = typeof req.body?.code === "string" ? req.body.code as string : "";
    const m = CODE.exec(code);
    if (!m || m[1] !== o.tenantId || m[2] !== o.siteId) return void res.status(401).end();
    let token: unknown;
    try {
      const r = await fetch(`${portal}/api/tenants/${encodeURIComponent(o.tenantId)}/sites/${encodeURIComponent(o.siteId)}/feedback/review-exchange`,
        { method: "POST", headers: { "content-type": "application/json", origin: self.origin }, body: JSON.stringify({ code }), redirect: "error", signal: AbortSignal.timeout(8000) });
      if (r.status !== 201) { await r.body?.cancel(); return void res.status(r.status === 401 ? 401 : 503).end(); }
      token = (await r.json() as { data?: { token?: unknown } }).data?.token;
    } catch { return void res.status(503).end(); }
    if (typeof token !== "string" || (await check(token)) !== true) return void res.status(503).end();
    setCookie(res, token, MAX_AGE_S);
    res.json({ token });
  });

  app.use(async (req, res, next) => {
    if (req.method !== "GET" && req.method !== "HEAD") return void res.status(405).end();
    const token = readCookie(req), ok = token ? await check(token) : false;
    if (ok) return next();
    if (token && ok === false) setCookie(res, "", 0);
    if (!req.accepts("html") || /\.[A-Za-z0-9]{2,5}$/.test(req.path)) return void res.status(ok === null ? 503 : 401).end();
    res.status(ok === null ? 503 : 401).type("text/html").send(entryPage(portal, ok === null));
  });

  // The page carries a marker where the Portal's review loader goes, so one build works against any Portal address.
  const loader = `<script src="${portal}/feedback/loader.js" data-tenant="${encodeURIComponent(o.tenantId)}" data-site="${encodeURIComponent(o.siteId)}" defer></script>`;
  app.get(identity.pages, async (_req, res) => {
    try {
      const html = await readFile(join(o.staticDir, "index.html"), "utf8"); // one page application: every listed address is the same file
      res.type("text/html").send(html.replace("<!--REVIEW-LOADER-->", () => loader));
    } catch { res.status(404).end(); }
  });
  app.use(express.static(o.staticDir, { index: false, dotfiles: "deny", redirect: false, cacheControl: false }));
  app.use((_req, res) => void res.status(404).end());
  return app;
}

const NOTICE = { closed: ["האתר פתוח לסקירה רק דרך אזור הלקוחות.", "This preview opens only from your PageLoom client area."], down: ["הסקירה לא זמינה כרגע. ההערות שכבר נשמרו לא אבדו; נסו שוב בעוד כמה דקות.", "The review is unavailable right now. Saved notes are not lost; please try again in a few minutes."] } as const;

const entryPage = (portal: string, unavailable = false) => `<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>PageLoom | סקירת האתר</title></head>
<body style="font-family:Arial,sans-serif;text-align:center;padding:48px 20px;color:#1c2333">
<p style="font-size:22px;font-weight:bold;color:#2f4bd8">PageLoom</p>
<p id="gate-msg">${NOTICE[unavailable ? "down" : "closed"][0]}<br><span dir="ltr" lang="en">${NOTICE[unavailable ? "down" : "closed"][1]}</span></p>
<p><a href="${portal}/client" style="display:inline-block;background:#2f4bd8;color:#fff;padding:12px 22px;border-radius:8px;text-decoration:none">כניסה לאזור הלקוחות · Client area</a></p>
<script src="/__gate/entry.js"></script></body></html>`;

// The code leaves the address bar at once; the session it is exchanged for is kept for this tab, where the Portal's loader reads it after the reload.
const ENTRY_JS = `(function () {
  var m = /[#&]pl-review=(plx_[A-Za-z0-9_.-]{20,200})/.exec(location.hash);
  if (!m) return;
  history.replaceState(null, "", location.pathname + location.search);
  var msg = document.getElementById("gate-msg");
  msg.textContent = "פותחים את הסקירה… · Opening…";
  function fail() { msg.textContent = "הקישור כבר לא תקף. חזרו לאזור הלקוחות ופתחו מחדש. · This link is no longer valid. Go back to your client area and open the review again."; }
  fetch("/__gate/session", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: m[1] }), credentials: "same-origin" })
    .then(function (r) { if (!r.ok) throw new Error("refused"); return r.json(); })
    .then(function (j) { sessionStorage.setItem("plr", j.token); location.reload(); })
    .catch(fail);
})();
`;
