import { applyLang, errText, fieldGroup, fieldHelp, fieldLabel, lang, t, toggleLang } from "/i18n.js";
import * as A from "/auth-client.js";
import { draftState } from "/status.js";
import { createPreview } from "/preview.js";
import { renderOwnerHome } from "/owner.js";
import { feedbackSection } from "/feedback-ui.js";
import { redeemInvitation } from "/claim.js";
import { loadInvite, clearInvite } from "/invite-store.js";
import { PASSWORD_RULES, passwordProblems } from "/password-policy.js";

// Security: the ID token lives in memory only (never localStorage), and every user-supplied value is
// rendered with textContent or property assignment - no HTML-string injection anywhere in this file.
let me = null, current = null, saveTimer = null, saving = null, dirtyIds = new Set(), draftVersion = 0, values = {}, schema = {}, uploading = 0, published = null;
const main = document.getElementById("main"), live = document.getElementById("live");
// Two entrances into this page: /owner (owners and staff) and /client (clients; the old "/" invitation links count as /client). This only chooses which screen is drawn;
// what a signed-in user may see or do is decided by the server from the membership record, never by this path.
const surface = location.pathname.replace(/\/+$/, "") === "/owner" ? "owner" : "client";
document.body.dataset.surface = surface;
const $ = id => document.getElementById(id);

function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) { if (v === false || v == null) continue; if (k === "class") el.className = v; else if (k.startsWith("on")) el.addEventListener(k.slice(2), v); else if (k in el && k !== "list") el[k] = v; else el.setAttribute(k, v); }
  for (const kid of kids.flat()) if (kid != null) el.append(kid);
  return el;
}
const say = text => { live.textContent = ""; setTimeout(() => { live.textContent = text; }, 30); };
const banner = (kind, text) => h("p", { class: `msg ${kind}`, role: kind === "error" ? "alert" : "status" }, text);

async function api(method, path, body, raw) {
  const token = await A.getToken();
  const r = await fetch(path, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body && !raw ? { "content-type": "application/json" } : {}), ...(raw ? { "content-type": "application/octet-stream" } : {}) }, body: raw ? raw : body ? JSON.stringify(body) : undefined, cache: "no-store" });
  const ct = r.headers.get("content-type") ?? "";
  const data = ct.includes("json") ? await r.json().catch(() => null) : await r.blob();
  if (r.status === 401 && token) { await A.logout(); me = null; renderLogin(t("sessionEnded")); throw new Error("UNAUTH"); }
  if (!r.ok) { const e = new Error(data?.error?.code ?? "GENERIC"); e.code = data?.error?.code ?? "GENERIC"; e.status = r.status; throw e; }
  return ct.includes("json") ? data.data : data;
}
const siteBase = () => `/api/tenants/${encodeURIComponent(current.tenantId)}/sites/${encodeURIComponent(current.siteId)}`;

function chrome() {
  $("lang").textContent = t("lang"); $("skip").textContent = t("skip");
  $("help").textContent = t("help"); $("help").hidden = !me;
  $("logout").textContent = t("logout"); $("logout").hidden = !me;
  const brand = t(surface === "owner" ? "brandOwner" : "brandClient"); $("brandName").textContent = brand; document.title = brand;
}
$("lang").addEventListener("click", () => { toggleLang(); me ? renderApp() : renderLogin(); });
$("logout").addEventListener("click", async () => {
  let revoked = true;
  if (me && me.role === "client") { try { await api("POST", "/api/review-sessions/revoke"); } catch (e) { revoked = false; } } // end open review links before the sign-in goes away
  await A.logout(); me = null; current = null; ownerNotice = null; renderLogin(revoked ? undefined : t("revokeFailed"));
});
$("help").addEventListener("click", () => { if (isStaff() && !current) { ownerHelp = !ownerHelp; renderApp(); return; } localStorage.removeItem("tourDone"); renderApp(); }); // staff on the client list: show/hide its own help (the site tour only exists inside the editor)

let inviteToken = surface === "client" ? loadInvite(location.search, localStorage) : null; // invitations belong to the client entrance only
if (inviteToken && new URLSearchParams(location.search).get("invite") === inviteToken) fetch("/api/invitations/opened", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token: inviteToken }), keepalive: true }).catch(() => {});
if (surface === "client" && location.pathname === "/") history.replaceState(null, "", "/client"); // an old invitation link (/?invite=...) lands on the client entrance
else if (inviteToken || location.search) history.replaceState(null, "", location.pathname); // keep the invitation token out of history and referrers
let authView = inviteToken ? "signup" : "signin"; // one form at a time: an invited person starts on "create account", everyone else on "sign in"

async function enterApp() {
  let claimErr = null; ownerNotice = null; ownerHelp = false; // a one-time invitation link never survives a sign-out/sign-in
  if (inviteToken) {
    let r; // a temporary failure keeps the invitation (retry); only a final answer from the portal uses it up
    try { r = await redeemInvitation({ claim: () => api("POST", "/api/invitations/claim", { token: inviteToken }), refresh: () => A.refreshToken() }); } catch (e) { if (e.message === "UNAUTH") return; throw e; }
    if (r.state === "retry") { renderLoadFailed(); return; }
    if (r.state === "rejected") claimErr = r.code;
    inviteToken = null; clearInvite(localStorage); // final answer (claimed or refused) uses the invitation up; a temporary failure returned above and keeps it
  }
  try { me = await api("GET", "/api/me"); }
  catch (e) {
    if (e.message === "UNAUTH") return;
    // 403/404: signed in fine but no membership. Anything else (network, 5xx): the portal could not be loaded - stay signed in and offer a retry.
    if (e.status === 403 || e.status === 404) { await A.logout(); me = null; renderLogin(claimErr ? errText(claimErr) : t("noAccess")); return; }
    me = null; renderLoadFailed(); return;
  }
  // The entrance and the account must match: a client never gets the admin screens, and an owner is pointed to the owner entrance. The server enforces the real limits either way.
  if (surface === "owner" && !isStaff()) { await A.logout(); me = null; renderLogin(t("notStaff")); return; }
  if (surface === "client" && isStaff()) { await A.logout(); me = null; renderLogin(t("useOwnerLogin")); return; }
  if (isStaff()) await loadBoard();
  try { current = null; renderApp(); } catch { me = null; renderLoadFailed(); return; }
  if (claimErr) main.prepend(banner("error", errText(claimErr)));
}

/** Signed in, but the portal data could not be loaded: say so (it is NOT a wrong password) and offer a retry or a sign-out. */
function renderLoadFailed() {
  applyLang(); chrome(); main.replaceChildren();
  main.append(h("section", { class: "card login" }, h("h1", {}, t("signInTitle")), banner("error", t("portalLoadFailed")),
    h("div", { class: "row" }, h("button", { type: "button", onclick: () => enterApp() }, t("reload")), h("button", { type: "button", class: "ghost", onclick: async () => { await A.logout(); renderLogin(); } }, t("logout")))));
}

/** Which message a failed sign-in deserves: wrong details, no connection, too many tries, disabled account, or the service itself. */
function signInErrorKey(e) {
  const code = e && e.code;
  if (code === "auth/network-request-failed" || e instanceof TypeError) return "loginNetwork";
  if (["auth/invalid-credential", "auth/wrong-password", "auth/user-not-found", "auth/invalid-email", "auth/missing-password"].includes(code) || (e && e.message === "LOGIN")) return "loginFailed";
  if (code === "auth/too-many-requests") return "loginTooMany";
  if (code === "auth/user-disabled") return "loginDisabled";
  return "loginUnavailable";
}

function renderLogin(message) {
  applyLang(); chrome(); main.replaceChildren();
  const mode = A.getMode();
  if (mode === "firebase" && inviteToken && authView === "signup") { main.append(signUpForm()); return; } // one form at a time
  const err = h("div"), email = h("input", { id: "email", type: "email", autocomplete: "username", required: true }), pw = h("input", { id: "pw", type: "password", autocomplete: "current-password", required: true });
  const form = h("form", { class: "card login", onsubmit: async e => {
    e.preventDefault(); err.replaceChildren();
    let r;
    try { r = await A.signIn(email.value, pw.value); }
    catch (ex) { err.replaceChildren(banner("error", t(signInErrorKey(ex)))); return; }
    pw.value = ""; if (r.status === "mfa") return renderMfaCode(r.resolver);
    await enterApp(); // its own failures are reported by enterApp (no access / could not load), never as a wrong password
  } }, h("h1", {}, t(surface === "owner" ? "ownerSignInTitle" : "clientSignInTitle")), message ? banner("info", message) : null, err,
    h("div", { class: "field" }, h("label", { for: "email" }, t("email")), email), h("div", { class: "field" }, h("label", { for: "pw" }, t("password")), pw),
    h("div", { class: "row" }, h("button", { type: "submit" }, t("signIn")),
      mode === "firebase" ? h("button", { type: "button", class: "ghost", onclick: async () => { err.replaceChildren(); if (email.value) { try { await A.resetPassword(email.value); } catch { /* never reveal whether the address exists */ } } err.replaceChildren(banner("info", t("resetSent"))); } }, t("forgot")) : null));
  main.append(form);
  if (mode === "firebase" && surface === "client" && !inviteToken) main.append(h("p", { class: "help" }, t("firstTimeHint"))); // an invited person with no account yet cannot sign in or reset a password: point them to the invitation link
  if (mode === "firebase" && inviteToken) main.append(h("p", {}, h("button", { type: "button", class: "ghost", onclick: () => { authView = "signup"; renderLogin(); } }, t("haveInvite"))));
  email.focus();
}

function signUpForm() {
  const err = h("div"), email = h("input", { id: "suEmail", type: "email", autocomplete: "email", required: true }), pw = h("input", { id: "suPw", type: "password", autocomplete: "new-password", required: true, "aria-describedby": "suRules" });
  // The real rules, listed up front; each one ticks off as the password meets it (state is also in the text, not only the colour).
  const rules = h("ul", { id: "suRules", class: "pwrules" }, PASSWORD_RULES.map(r => h("li", { "data-rule": r.key }, "")));
  const paint = (showMissing) => { const bad = passwordProblems(pw.value); rules.querySelectorAll("li").forEach(li => { const ok = !bad.includes(li.dataset.rule); li.className = ok ? "ok" : (showMissing ? "bad" : ""); li.textContent = (ok ? "\u2713 " : "\u2717 ") + t("pwRule_" + li.dataset.rule); }); return bad; };
  pw.addEventListener("input", () => paint(false)); paint(false);
  return h("form", { class: "card login", onsubmit: async e => {
    e.preventDefault(); err.replaceChildren();
    if (paint(true).length) { err.replaceChildren(banner("error", t("passwordTooWeak"))); pw.focus(); return; } // clear message next to the field, nothing is sent
    try { await A.signUp(email.value, pw.value); err.replaceChildren(banner("ok", t("verifySent"))); } catch (x) { err.replaceChildren(banner("error", t(x && x.code === "portal/verified" ? "signUpExists" : (x && x.code === "auth/password-does-not-meet-requirements" ? "passwordTooWeak" : "signUpFailed")))); }
  } }, h("h2", {}, t("signUpTitle")), err,
    h("div", { class: "field" }, h("label", { for: "suEmail" }, t("email")), email), h("div", { class: "field" }, h("label", { for: "suPw" }, t("newPassword")), pw, h("div", { class: "hint" }, t("passwordHint")), rules), h("div", { class: "row" }, h("button", { type: "submit" }, t("createAccount")), h("button", { type: "button", class: "ghost", onclick: () => { authView = "signin"; renderLogin(); } }, t("haveAccount"))));
}

function renderMfaCode(resolver) {
  chrome(); main.replaceChildren();
  const err = h("div"), code = h("input", { id: "mfaCode", type: "text", inputMode: "numeric", autocomplete: "one-time-code", pattern: "[0-9]{6}", maxLength: 6, required: true, dir: "ltr" });
  main.append(h("form", { class: "card login", onsubmit: async e => {
    e.preventDefault(); err.replaceChildren();
    try { await A.completeMfa(resolver, code.value.trim()); await enterApp(); } catch { err.replaceChildren(banner("error", t("mfaFailed"))); code.value = ""; code.focus(); }
  } }, h("h1", {}, t("mfaTitle")), err, h("div", { class: "field" }, h("label", { for: "mfaCode" }, t("mfaCode")), code), h("button", { type: "submit" }, t("mfaVerify"))));
  code.focus();
}

function renderMfaEnroll() {
  chrome(); main.replaceChildren();
  const box = h("div"), card = h("section", { class: "card login", "aria-labelledby": "mfaH" }, h("h1", { id: "mfaH" }, t("mfaEnrollTitle")), h("p", {}, t("mfaEnrollIntro")), box);
  if (A.getMode() !== "firebase") { box.append(banner("info", t("mfaDevOnly"))); main.append(card); return; }
  box.append(h("button", { type: "button", onclick: async ev => {
    ev.target.disabled = true;
    try {
      const { secret, key, uri } = await A.startTotpEnrollment(), err = h("div"), code = h("input", { id: "enrollCode", type: "text", inputMode: "numeric", autocomplete: "one-time-code", pattern: "[0-9]{6}", maxLength: 6, required: true, dir: "ltr" });
      box.replaceChildren(h("p", {}, t("mfaKey")), h("p", { class: "mono" }, key), h("div", { class: "field" }, h("label", { for: "enrollUri" }, "otpauth"), h("input", { id: "enrollUri", type: "text", readOnly: true, value: uri, dir: "ltr" })), err,
        h("form", { onsubmit: async e => { e.preventDefault(); err.replaceChildren(); try { await A.finishTotpEnrollment(secret, code.value.trim()); await A.logout(); me = null; renderLogin(t("mfaDoneLogin")); } catch { err.replaceChildren(banner("error", t("mfaFailed"))); } } },
          h("div", { class: "field" }, h("label", { for: "enrollCode" }, t("mfaCode")), code), h("button", { type: "submit" }, t("mfaConfirm"))));
      code.focus();
    } catch { box.append(banner("error", errText("GENERIC"))); ev.target.disabled = false; }
  } }, t("mfaStart")));
  main.append(card);
}

const isStaff = () => me.role === "owner" || me.role === "admin";
let ownerHelp = false; // owner/admin help card on the client list
let ownerNotice = null; // the one-time invitation link of a just-created client; dropped when the owner leaves the list
let ownerBoard = []; // per-client feedback status for the owner dashboard (staff only; the server decides which clients each person may see)
async function loadBoard() { try { ownerBoard = await api("GET", "/api/feedback/overview"); } catch (e) { if (e.message === "UNAUTH") throw e; ownerBoard = []; } }
async function ownerRefresh(notice) {
  me = await api("GET", "/api/me"); await loadBoard(); ownerNotice = notice ?? null; renderApp();
}
function renderOwner() {
  // ownerNotice is data ({ token, expiresAt }), drawn again on every render so a language switch translates it too
  main.append(...renderOwnerHome({ me, api, h, banner, main, say, onOpen: s => { ownerNotice = null; current = s; renderApp(); }, refresh: ownerRefresh, notice: ownerNotice, board: ownerBoard, help: ownerHelp, closeHelp: () => { ownerHelp = false; renderApp(); } }));
}

function sitesOf(me) { return me.tenants.flatMap(tn => tn.sites.map(s => ({ tenantId: tn.id, tenantName: tn.name, siteId: s, phase: tn.phase }))); }

function renderApp() {
  applyLang(); chrome(); main.replaceChildren();
  if (me.mfaRequired) { renderMfaEnroll(); return; }
  const sites = sitesOf(me);
  if (isStaff() && !current) { renderOwner(); return; } // owner and admin start on the client list (admin: only the assigned clients), also when it is empty
  if (!sites.length) { main.append(banner("error", t("noSites"))); return; }
  if (!current) current = sites[0];
  const children = [];
  if (isStaff()) children.push(h("div", { class: "row" }, h("button", { type: "button", class: "ghost", onclick: () => { current = null; renderApp(); } }, t("ownBack"))));
  if (!localStorage.getItem("tourDone") && !(me.role === "client" && current.phase === "prelaunch")) children.push(h("section", { class: "card tour", "aria-labelledby": "tourH" }, h("h2", { id: "tourH" }, t("tourTitle")), h("ol", {}, ["tour1", "tour2", "tour3", "tour4"].map(k => h("li", {}, t(k)))), h("button", { type: "button", onclick: ev => { localStorage.setItem("tourDone", "1"); ev.target.closest("section").remove(); } }, t("gotIt"))));
  if (sites.length > 1) {
    const sel = h("select", { id: "siteSel", onchange: ev => { current = sites[Number(ev.target.value)]; loadSite(); } }, sites.map((s, i) => h("option", { value: String(i), selected: s === current }, `${s.tenantName} — ${s.siteId}`)));
    children.push(h("div", { class: "card field" }, h("label", { for: "siteSel" }, t("chooseSite")), sel));
  }
  children.push(h("div", { id: "site" }), h("div", { id: "fb" }));
  main.append(...children); loadSite();
}

async function loadSite() {
  const root = $("site"); root.replaceChildren(h("p", {}, t("loading")));
  clearTimeout(saveTimer); dirtyIds = new Set();
  $("fb").replaceChildren(feedbackSection({ h, api, banner, say, lang, role: me.role, tenantId: current.tenantId, siteId: current.siteId, tenantName: current.tenantName }));
  if (me.role === "client" && current.phase === "prelaunch") { root.replaceChildren(h("section", { class: "card" }, h("h2", {}, t("reviewOnlyTitle")), h("p", {}, t("reviewOnlyBody")))); return; } // pre-launch: website review only, no editor, no publishing (also refused server-side)
  try {
    const c = await api("GET", `${siteBase()}/content`);
    schema = c.schema; values = { ...c.draft.values }; draftVersion = c.draft.version; published = c.published;
    const v = await api("GET", `${siteBase()}/versions`);
    await loadEnquiries();
    renderEditor(root, c, v);
  } catch (e) { if (e.message !== "UNAUTH") root.replaceChildren(banner("error", errText(e.code))); }
}

let enquiries = [], enquiriesFailed = false;
async function loadEnquiries() {
  enquiriesFailed = false;
  try { enquiries = await api("GET", `/api/tenants/${encodeURIComponent(current.tenantId)}/enquiries`); }
  catch (e) { if (e.message === "UNAUTH") throw e; enquiries = []; enquiriesFailed = true; } // the editor must keep working even if this list cannot load
}
const enquiryItem = q => h("li", { class: "enq" },
  h("div", { class: "enq-head" }, h("strong", {}, q.name), h("span", { class: "help" }, q.createdAt ? new Date(q.createdAt).toLocaleString(lang === "he" ? "he-IL" : "en-GB") : "")),
  h("div", { class: "enq-contact", dir: "ltr" }, [q.phone, q.email].filter(Boolean).join(" · ")),
  [q.occasion, q.guests && `${t("enqGuests")}: ${q.guests}`, q.location].filter(Boolean).length ? h("div", { class: "help" }, [q.occasion, q.guests && `${t("enqGuests")}: ${q.guests}`, q.location].filter(Boolean).join(" · ")) : null,
  h("p", { class: "enq-msg" }, q.message),
  enquiryActions(q));
async function enqAct(fn, okText) {
  try { await fn(); await loadEnquiries(); $("enq")?.replaceWith(enquiriesCard()); say(okText); }
  catch (e) { if (e.message !== "UNAUTH") say(errText(e.code)); }
}
const enquiryActions = q => {
  const base = `/api/tenants/${encodeURIComponent(current.tenantId)}/enquiries/${encodeURIComponent(q.id)}`, handled = q.status === "handled", box = h("div", { class: "enq-actions" });
  const toggle = h("button", { type: "button", class: "ghost", onclick: () => enqAct(() => api("PUT", `${base}/status`, { status: handled ? "new" : "handled" }), handled ? t("enqMarkNew") : t("enqHandled")) }, handled ? t("enqMarkNew") : t("enqMarkHandled"));
  box.append(...(handled ? [h("span", { class: "help" }, t("enqHandled"))] : []), toggle); // never append(null): it would print the text "null"
  if (me.role !== "client") {
    const del = h("button", { type: "button", class: "ghost", onclick: () => {
      const bar = h("div", { class: "msg info", role: "alertdialog", "aria-label": t("enqDeleteConfirm") }, t("enqDeleteConfirm"), " ",
        h("button", { type: "button", onclick: () => enqAct(() => api("POST", `${base}/delete`, { confirm: true }), t("enqDeleted")) }, t("enqDeleteYes")), " ",
        h("button", { type: "button", class: "ghost", onclick: () => { bar.remove(); del.focus(); } }, t("cancel")));
      box.append(bar); bar.querySelector("button").focus();
    } }, t("enqDelete"));
    box.append(del);
  }
  return box;
};
const enquiriesCard = () => h("section", { class: "card", id: "enq", "aria-labelledby": "enqH" }, h("h2", { id: "enqH" }, t("enquiries")),
  enquiriesFailed ? banner("error", t("enqFailed")) : h("ul", { class: "versions enqs" }, enquiries.length ? enquiries.map(enquiryItem) : [h("li", {}, t("noEnquiries"))]));

const label = fieldLabel;
function renderEditor(root, c, versions) {
  const status = h("span", { id: "saveState", class: "status", role: "status" }), msgBox = h("div", { id: "msgs" }), pub = h("button", { type: "button", id: "pubBtn" }, t("publish"));
  const setStatus = (kind, text) => { status.className = `status ${kind}`; status.textContent = text; };
  setStatus("saved", t("saved"));
  published = c.published ?? null;
  const stateBox = h("div", { id: "pubState", role: "status" });
  const when = iso => iso ? new Date(iso).toLocaleString(lang === "he" ? "he-IL" : "en-GB") : "";
  const refreshState = () => {
    const st = draftState(schema, values, published), live = st.version ? `${st.version}${st.publishedAt ? ` ${t("stOn")} ${when(st.publishedAt)}` : ""}` : "";
    stateBox.className = `pubstate ${st.kind}`; stateBox.replaceChildren();
    if (st.kind === "never") stateBox.append(h("strong", {}, "◐ " + t("stNever")), h("div", { class: "sub" }, t("stNeverSub")));
    else if (st.kind === "changed") stateBox.append(h("strong", {}, "● " + t("stChanged")), h("div", { class: "sub" }, `${t("stChangedSub")} (${t("version")} ${live}).`), h("div", { class: "sub" }, `${t("stAreas")}: ${st.changed.map(id => label(id, schema[id])).join(", ")}`));
    else stateBox.append(h("strong", {}, `✓ ${t("stSame")} ${live}`), h("div", { class: "sub" }, t("stSameSub")));
    for (const id of Object.keys(schema)) {
      const host = document.getElementById(`f_${id}`)?.closest(".field"); if (!host) continue;
      host.querySelector(".chg")?.remove();
      if (st.changed.includes(id)) host.querySelector("label")?.after(h("span", { class: "chg" }, ` · ${t("fieldChanged")}`));
    }
    pub.disabled = st.kind === "same"; pub.title = st.kind === "same" ? t("nothingToPublish") : "";
  };
  const fields = h("div", {}), groups = new Map();
  const previewFns = [];
  const areaOf = def => { const g = fieldGroup(def); if (!groups.has(g)) { const box = h("fieldset", { class: "area" }, h("legend", {}, g)); groups.set(g, box); fields.append(box); } return groups.get(g); };
  for (const [id, def] of Object.entries(schema)) {
    const lockedForMe = me.role === "client" && !def.clientEditable, fid = `f_${id}`;
    if (def.type === "image") { areaOf(def).append(imageField(id, def, fid, lockedForMe, setStatus, msgBox, previewFns)); continue; }
    const input = h("input", { id: fid, type: def.type === "link" ? "url" : "text", maxLength: def.maxLength, value: values[id] ?? "", readOnly: lockedForMe, required: !!def.required, dir: def.type === "link" ? "ltr" : "auto" });
    const count = h("span", {}, `${(values[id] ?? "").length}/${def.maxLength} ${t("chars")}`);
    input.addEventListener("input", () => { values[id] = input.value; count.textContent = `${input.value.length}/${def.maxLength} ${t("chars")}`; markDirty(id, setStatus, msgBox); previewFns.forEach(f => f()); });
    const help = fieldHelp(id, def);
    areaOf(def).append(h("div", { class: "field" }, h("label", { for: fid }, label(id, def), def.required ? h("span", { title: t("requiredMark"), "aria-label": t("requiredMark") }, " *") : null), help ? h("div", { class: "help", id: `${fid}_h` }, help) : null, input, h("div", { class: "hint" }, h("span", {}, lockedForMe ? t("protectedField") : ""), count)));
    if (help) input.setAttribute("aria-describedby", `${fid}_h`);
  }
  const pv = createPreview({ t, lang, name: current.tenantName, loadBlob, labelOf: (id, def) => label(id, def) }), prev = pv.el; prev.id = "preview";
  const renderPrev = () => pv.update(schema, values); previewFns.push(renderPrev, refreshState); renderPrev();
  window.__flush = () => flush(setStatus, msgBox);
  pub.addEventListener("click", () => confirmPublish(pub, setStatus, msgBox, root));
  const vlist = h("ul", { class: "versions" }, versions.length ? versions.map(v => h("li", {}, h("span", {}, `${t("version")} ${v.version} · ${new Date(v.publishedAt).toLocaleString(lang === "he" ? "he-IL" : "en-GB")}`), h("button", { type: "button", class: "ghost", onclick: ev => confirmRestore(ev.target, v.version, root, msgBox) }, t("restore")))) : [h("li", {}, t("noVersions"))]);
  root.replaceChildren(h("div", { class: "grid" },
    h("section", { class: "card", "aria-labelledby": "edH" }, h("h2", { id: "edH" }, t("editing")), stateBox, h("p", { class: "help" }, t("editHelp")), msgBox, fields, h("div", { class: "row" }, pub, status), h("p", { class: "help" }, t("publishHelp"))),
    h("div", {}, h("section", { class: "card", "aria-labelledby": "pvH" }, h("h2", { id: "pvH" }, t("preview")), prev), h("section", { class: "card", "aria-labelledby": "vH" }, h("h2", { id: "vH" }, t("versions")), vlist), enquiriesCard())));
  refreshState();
}

const blobCache = new Map();
async function loadBlob(assetId) {
  const key = `${current.tenantId}/${assetId}`; if (blobCache.has(key)) return blobCache.get(key);
  try { const blob = await api("GET", `${siteBase()}/assets/${encodeURIComponent(assetId)}/file`); const u = URL.createObjectURL(blob); blobCache.set(key, u); return u; } catch { return null; }
}

/** PUT the bytes to the signed URL exactly as the server signed it (method + headers). No Authorization header: the URL itself is the permission. */
async function putSigned(slot, file) {
  let r;
  try { r = await fetch(slot.url, { method: slot.method || "PUT", headers: slot.headers, body: file, cache: "no-store", credentials: "omit" }); }
  catch { const e = new Error("UPLOAD_NETWORK"); e.code = "UPLOAD_NETWORK"; throw e; }
  if (!r.ok) { const e = new Error("UPLOAD_REJECTED"); e.code = "UPLOAD_REJECTED"; e.status = r.status; throw e; }
}

function imageField(id, def, fid, locked, setStatus, msgBox, previewFns) {
  const holder = h("div", {}), info = h("span", { class: "status" }, values[id] ? "" : t("noImage"));
  const refresh = async () => { holder.replaceChildren(); if (values[id]) { const u = await loadBlob(values[id]); if (u) holder.append(h("img", { class: "thumb", src: u, alt: "" })); } info.textContent = values[id] ? "" : t("noImage"); };
  refresh();
  const file = h("input", { id: fid, type: "file", accept: "image/jpeg,image/png,image/webp", disabled: locked });
  file.addEventListener("change", async () => {
    const f = file.files[0]; if (!f) return; msgBox.replaceChildren(); info.textContent = t("uploading"); uploading++;
    try {
      const init = await api("POST", `${siteBase()}/assets`, { size: f.size });
      if (init.upload) await putSigned(init.upload, f); // production: straight to the quarantine bucket with the short-lived signed URL
      else await api("PUT", `${siteBase()}/assets/${init.assetId}/blob`, null, f); // development: through the API
      const fin = await api("POST", `${siteBase()}/assets/${init.assetId}/finalize`);
      if (fin.status !== "clean") { info.textContent = ""; msgBox.replaceChildren(banner("error", errText(fin.reason))); return; }
      values[id] = init.assetId; markDirty(id, setStatus, msgBox); await refresh(); info.textContent = t("imageOk"); say(t("imageOk")); previewFns.forEach(fn => fn());
    } catch (e) { info.textContent = ""; if (e.message !== "UNAUTH") msgBox.replaceChildren(banner("error", errText(e.code))); } finally { uploading--; file.value = ""; }
  });
  const help = fieldHelp(id, def); file.setAttribute("aria-describedby", `${fid}_h`);
  return h("div", { class: "field" }, h("label", { for: fid }, label(id, def)), h("div", { class: "help", id: `${fid}_h` }, help ? `${help} ` : "", t("imageHelp")), holder, h("div", { class: "row" }, file, info), locked ? h("div", { class: "hint" }, t("protectedField")) : null);
}

function markDirty(id, setStatus, msgBox) { dirtyIds.add(id); setStatus("dirty", t("dirty")); clearTimeout(saveTimer); saveTimer = setTimeout(() => flush(setStatus, msgBox), 1500); }
async function flush(setStatus, msgBox) {
  clearTimeout(saveTimer); if (saving) await saving; if (!dirtyIds.size) return true;
  const ids = [...dirtyIds], body = Object.fromEntries(ids.map(i => [i, values[i] ?? ""])); setStatus("", t("saving"));
  saving = (async () => {
    try { const r = await api("PUT", `${siteBase()}/draft`, { expectedVersion: draftVersion, values: body }); draftVersion = r.version; ids.forEach(i => dirtyIds.delete(i)); msgBox.replaceChildren(); setStatus("saved", t("saved")); return true; }
    catch (e) {
      if (e.message === "UNAUTH") return false; setStatus("dirty", t("dirty"));
      const box = banner("error", errText(e.code)); if (e.code === "VERSION_CONFLICT") box.append(" ", h("button", { type: "button", class: "ghost", onclick: loadSite }, t("reload")));
      msgBox.replaceChildren(box); return false;
    } finally { saving = null; }
  })();
  return saving;
}

function confirmPublish(btn, setStatus, msgBox, root) {
  const bar = h("div", { class: "msg info", role: "alertdialog", "aria-label": t("publishConfirm") }, t("publishConfirm"), " ",
    h("button", { type: "button", onclick: async () => {
      bar.remove(); btn.disabled = true;
      try { if (!(await flush(setStatus, msgBox)) && dirtyIds.size) return; const r = await api("POST", `${siteBase()}/publish`); msgBox.replaceChildren(banner("ok", `${t("published")} ${r.version}`)); say(`${t("published")} ${r.version}`); const v = await api("GET", `${siteBase()}/versions`); const c = await api("GET", `${siteBase()}/content`); renderEditor(root, c, v); $("msgs").replaceChildren(banner("ok", `${t("published")} ${r.version}`)); }
      catch (e) { if (e.message !== "UNAUTH") msgBox.replaceChildren(banner("error", errText(e.code))); } finally { btn.disabled = false; }
    } }, t("yes")), " ", h("button", { type: "button", class: "ghost", onclick: () => { bar.remove(); btn.focus(); } }, t("cancel")));
  msgBox.replaceChildren(bar); bar.querySelector("button").focus();
}
function confirmRestore(btn, version, root, msgBox) {
  const bar = h("div", { class: "msg info", role: "alertdialog" }, `${t("restoreConfirm")} ${version}?`, " ",
    h("button", { type: "button", onclick: async () => { try { const r = await api("POST", `${siteBase()}/restore/${version}`); await loadSite(); $("msgs").replaceChildren(banner("ok", `${t("restored")} ${r.version}`)); say(`${t("restored")} ${r.version}`); } catch (e) { if (e.message !== "UNAUTH") msgBox.replaceChildren(banner("error", errText(e.code))); } } }, t("yes")), " ",
    h("button", { type: "button", class: "ghost", onclick: () => { bar.remove(); btn.focus(); } }, t("cancel")));
  msgBox.replaceChildren(bar); bar.querySelector("button").focus();
}
addEventListener("beforeunload", e => { if (dirtyIds.size || uploading) { e.preventDefault(); } });
async function boot() { try { await A.init(); } catch { main.replaceChildren(banner("error", t("authUnavailable"))); return; } renderLogin(); }
boot();
