/* PageLoom review loader. Embed on a client site:  <script src="<PORTAL-ORIGIN>/feedback/loader.js" data-tenant="TENANT" data-site="main" defer></script>
 * Inert for ordinary visitors: it does nothing unless the address carries #pl-review=<one-time code> (the link the client's Portal gives them) or a
 * review is already running in this tab. The code leaves the address bar at once and is exchanged once for a session that lives only in this tab. */
(function () {
  "use strict";
  var me = document.currentScript;
  if (!me || !me.src) return;
  var KEY = "plr", m = /[#&]pl-review=(plx_[A-Za-z0-9_.-]{20,200})/.exec(location.hash), api = new URL(me.src).origin, kept = null;
  if (m) { try { history.replaceState(null, "", location.pathname + location.search); } catch (e) { /* the code is single use anyway */ } }
  try { kept = sessionStorage.getItem(KEY); } catch (e) { /* storage blocked */ }
  // One site copy belongs to one client: the script tag names the client and site, the code and token name them too, and both must be present and equal.
  // Anything missing or different means no review tool at all (the Portal re-checks on every request as well).
  function mine(value) {
    var hint = /^pl[rx]_([A-Za-z0-9_-]{1,64})\.([A-Za-z0-9_-]{1,40})\.[A-Za-z0-9_-]{20,}$/.exec(value || "");
    return !!hint && hint[1] === me.dataset.tenant && hint[2] === me.dataset.site;
  }
  function forget() { try { sessionStorage.removeItem(KEY); } catch (e) { /* nothing kept */ } }
  function start(token) {
    var s = document.createElement("script");
    s.src = api + "/feedback/overlay.js";
    s.dataset.api = api; s.dataset.tenant = me.dataset.tenant; s.dataset.site = me.dataset.site; s.dataset.token = token;
    document.head.appendChild(s);
  }
  function warn() {
    var b = document.createElement("div");
    b.setAttribute("role", "alert");
    b.style.cssText = "position:fixed;inset:0 0 auto 0;z-index:2147483647;background:#fdecea;color:#611a15;padding:12px 16px;font:14px/1.5 Arial,sans-serif;text-align:center";
    b.textContent = "קישור הסקירה כבר לא תקף. חזרו לאזור הלקוחות ופתחו את הסקירה מחדש. · This review link is no longer valid. Open the review again from your client area.";
    (document.body || document.documentElement).appendChild(b);
  }
  if (!m) { if (mine(kept)) start(kept); else if (kept) forget(); return; }
  if (!mine(m[1])) { forget(); return; }
  fetch(api + "/api/tenants/" + encodeURIComponent(me.dataset.tenant) + "/sites/" + encodeURIComponent(me.dataset.site) + "/feedback/review-exchange",
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code: m[1] }), credentials: "omit", cache: "no-store" })
    .then(function (r) { if (!r.ok) throw new Error("refused"); return r.json(); })
    .then(function (j) {
      var token = j.data.token;
      if (!mine(token)) throw new Error("refused");
      try { sessionStorage.setItem(KEY, token); } catch (e) { /* this page load only */ }
      start(token);
    })
    .catch(function () { if (mine(kept)) start(kept); else { forget(); warn(); } });
})();
