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
  // One site copy belongs to one client: the script tag names the client and site, the link names them too, and both must be present and equal.
  // Anything missing or different means no review tool at all (the Portal re-checks the token on every request as well).
  var hint = /^plr_([A-Za-z0-9_-]{1,64})\.([A-Za-z0-9_-]{1,40})\.[A-Za-z0-9_-]{20,}$/.exec(token);
  if (!hint || hint[1] !== me.dataset.tenant || hint[2] !== me.dataset.site) { try { sessionStorage.removeItem(KEY); } catch (e) { /* nothing kept */ } return; }
  s.dataset.api = api; s.dataset.tenant = hint[1]; s.dataset.site = hint[2]; s.dataset.token = token;
  document.head.appendChild(s);
})();
