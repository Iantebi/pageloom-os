/* PageLoom review loader. Embed on a client site:  <script src="<PORTAL-ORIGIN>/feedback/loader.js" data-tenant="TENANT" data-site="main" defer></script>
 * Inert for ordinary visitors: it does nothing unless the address carries #pl-review=<token> (the link the client's Portal gives them) or a
 * review is already running in this tab. The token is moved out of the address bar at once and lives only in this tab (sessionStorage). */
(function () {
  "use strict";
  var me = document.currentScript;
  if (!me || !me.src) return;
  var KEY = "plr", m = /[#&]pl-review=(plr_[A-Za-z0-9_.-]{20,200})/.exec(location.hash), token = null;
  try {
    if (m) {
      token = m[1]; sessionStorage.setItem(KEY, token);
      history.replaceState(null, "", location.pathname + location.search); // token out of the address bar and out of history
    } else token = sessionStorage.getItem(KEY);
  } catch (e) { token = m ? m[1] : null; }
  if (!token) return;
  var api = new URL(me.src).origin, s = document.createElement("script");
  s.src = api + "/feedback/overlay.js";
  // The link itself says which client and site it belongs to (routing only; the Portal re-checks it on every request), so one site copy can serve
  // several clients. Links without it (older ones) use the tenant/site written on this script tag.
  var hint = /^plr_([A-Za-z0-9_-]{1,64})\.([A-Za-z0-9_-]{1,40})\.[A-Za-z0-9_-]{20,}$/.exec(token);
  s.dataset.api = api; s.dataset.tenant = (hint && hint[1]) || me.dataset.tenant || ""; s.dataset.site = (hint && hint[2]) || me.dataset.site || "main"; s.dataset.token = token;
  document.head.appendChild(s);
})();
