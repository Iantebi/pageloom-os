/* PageLoom review loader. Embed on a client site:  <script src="<PORTAL-ORIGIN>/feedback/loader.js" data-tenant="TENANT" data-site="main" defer></script>
 * Inert for ordinary visitors: it does nothing unless the address carries #pl-review=<token> (the link the client's Portal gives them) or a
 * review is already running in this tab. The token is moved out of the address bar at once and lives only in this tab (sessionStorage). */
(function () {
  "use strict";
  var me = document.currentScript;
  if (!me || !me.src) return;
  var KEY = "plr", m = /[#&]pl-review=(plr_[A-Za-z0-9_-]{20,80})/.exec(location.hash), token = null;
  try {
    if (m) {
      token = m[1]; sessionStorage.setItem(KEY, token);
      history.replaceState(null, "", location.pathname + location.search); // token out of the address bar and out of history
    } else token = sessionStorage.getItem(KEY);
  } catch (e) { token = m ? m[1] : null; }
  if (!token) return;
  var api = new URL(me.src).origin, s = document.createElement("script");
  s.src = api + "/feedback/overlay.js";
  s.dataset.api = api; s.dataset.tenant = me.dataset.tenant || ""; s.dataset.site = me.dataset.site || "main"; s.dataset.token = token;
  document.head.appendChild(s);
})();
