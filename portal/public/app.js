import { applyLang, errText, lang, t, toggleLang } from "/i18n.js";

// Security: the ID token lives in memory only (never localStorage), and every user-supplied value is
// rendered with textContent or property assignment - no HTML-string injection anywhere in this file.
let token = null, me = null, current = null, saveTimer = null, saving = null, dirtyIds = new Set(), draftVersion = 0, values = {}, schema = {}, uploading = 0;
const main = document.getElementById("main"), live = document.getElementById("live");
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
  const r = await fetch(path, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body && !raw ? { "content-type": "application/json" } : {}), ...(raw ? { "content-type": "application/octet-stream" } : {}) }, body: raw ? raw : body ? JSON.stringify(body) : undefined, cache: "no-store" });
  const ct = r.headers.get("content-type") ?? "";
  const data = ct.includes("json") ? await r.json().catch(() => null) : await r.blob();
  if (r.status === 401 && token) { token = null; me = null; renderLogin(t("sessionEnded")); throw new Error("UNAUTH"); }
  if (!r.ok) { const e = new Error(data?.error?.code ?? "GENERIC"); e.code = data?.error?.code ?? "GENERIC"; e.status = r.status; throw e; }
  return ct.includes("json") ? data.data : data;
}
const siteBase = () => `/api/tenants/${encodeURIComponent(current.tenantId)}/sites/${encodeURIComponent(current.siteId)}`;

function chrome() {
  $("lang").textContent = t("lang"); $("skip").textContent = t("skip");
  $("help").textContent = t("help"); $("help").hidden = !me;
  $("logout").textContent = t("logout"); $("logout").hidden = !me;
  document.title = "PageLoom";
}
$("lang").addEventListener("click", () => { toggleLang(); me ? renderApp() : renderLogin(); });
$("logout").addEventListener("click", () => { token = null; me = null; current = null; renderLogin(); });
$("help").addEventListener("click", () => { localStorage.removeItem("tourDone"); renderApp(); });

function renderLogin(message) {
  applyLang(); chrome(); main.replaceChildren();
  const err = h("div"), email = h("input", { id: "email", type: "email", autocomplete: "username", required: true }), pw = h("input", { id: "pw", type: "password", autocomplete: "current-password", required: true });
  const form = h("form", { class: "card login", onsubmit: async e => {
    e.preventDefault(); err.replaceChildren();
    try {
      const r = await fetch("/dev/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: email.value, password: pw.value }) });
      if (!r.ok) throw new Error("LOGIN");
      token = (await r.json()).idToken; pw.value = "";
      me = await api("GET", "/api/me"); current = null; renderApp();
    } catch { token = null; err.replaceChildren(banner("error", t("loginFailed"))); }
  } }, h("h1", {}, t("signInTitle")), message ? banner("info", message) : null, err,
    h("div", { class: "field" }, h("label", { for: "email" }, t("email")), email), h("div", { class: "field" }, h("label", { for: "pw" }, t("password")), pw), h("button", { type: "submit" }, t("signIn")));
  main.append(form); email.focus();
}

function sitesOf(me) { return me.tenants.flatMap(tn => tn.sites.map(s => ({ tenantId: tn.id, tenantName: tn.name, siteId: s }))); }

function renderApp() {
  applyLang(); chrome(); main.replaceChildren();
  const sites = sitesOf(me);
  if (!sites.length) { main.append(banner("error", t("noSites"))); return; }
  if (!current) current = sites[0];
  const children = [];
  if (!localStorage.getItem("tourDone")) children.push(h("section", { class: "card tour", "aria-labelledby": "tourH" }, h("h2", { id: "tourH" }, t("tourTitle")), h("ol", {}, ["tour1", "tour2", "tour3", "tour4"].map(k => h("li", {}, t(k)))), h("button", { type: "button", onclick: ev => { localStorage.setItem("tourDone", "1"); ev.target.closest("section").remove(); } }, t("gotIt"))));
  if (sites.length > 1) {
    const sel = h("select", { id: "siteSel", onchange: ev => { current = sites[Number(ev.target.value)]; loadSite(); } }, sites.map((s, i) => h("option", { value: String(i), selected: s === current }, `${s.tenantName} — ${s.siteId}`)));
    children.push(h("div", { class: "card field" }, h("label", { for: "siteSel" }, t("chooseSite")), sel));
  }
  children.push(h("div", { id: "site" }));
  main.append(...children); loadSite();
}

async function loadSite() {
  const root = $("site"); root.replaceChildren(h("p", {}, t("loading")));
  clearTimeout(saveTimer); dirtyIds = new Set();
  try {
    const c = await api("GET", `${siteBase()}/content`);
    schema = c.schema; values = { ...c.draft.values }; draftVersion = c.draft.version;
    const v = await api("GET", `${siteBase()}/versions`);
    renderEditor(root, c, v);
  } catch (e) { if (e.message !== "UNAUTH") root.replaceChildren(banner("error", errText(e.code))); }
}

const label = (id, def) => def.label?.[lang] ?? id;
function renderEditor(root, c, versions) {
  const status = h("span", { id: "saveState", class: "status", role: "status" }), msgBox = h("div", { id: "msgs" }), pub = h("button", { type: "button", id: "pubBtn" }, t("publish"));
  const setStatus = (kind, text) => { status.className = `status ${kind}`; status.textContent = text; };
  setStatus("saved", t("saved"));
  const fields = h("div", {});
  const previewFns = [];
  for (const [id, def] of Object.entries(schema)) {
    const lockedForMe = me.role === "client" && !def.clientEditable, fid = `f_${id}`;
    if (def.type === "image") { fields.append(imageField(id, def, fid, lockedForMe, setStatus, msgBox, previewFns)); continue; }
    const input = h("input", { id: fid, type: def.type === "link" ? "url" : "text", maxLength: def.maxLength, value: values[id] ?? "", readOnly: lockedForMe, required: !!def.required, dir: def.type === "link" ? "ltr" : "auto" });
    const count = h("span", {}, `${(values[id] ?? "").length}/${def.maxLength} ${t("chars")}`);
    input.addEventListener("input", () => { values[id] = input.value; count.textContent = `${input.value.length}/${def.maxLength} ${t("chars")}`; markDirty(id, setStatus, msgBox); previewFns.forEach(f => f()); });
    fields.append(h("div", { class: "field" }, h("label", { for: fid }, label(id, def), def.required ? " *" : ""), input, h("div", { class: "hint" }, h("span", {}, lockedForMe ? t("protectedField") : ""), count)));
  }
  const prev = h("div", { class: "preview", id: "preview" }); const renderPrev = () => renderPreview(prev); previewFns.push(renderPrev); renderPrev();
  window.__flush = () => flush(setStatus, msgBox);
  pub.addEventListener("click", () => confirmPublish(pub, setStatus, msgBox, root));
  const vlist = h("ul", { class: "versions" }, versions.length ? versions.map(v => h("li", {}, h("span", {}, `${t("version")} ${v.version} · ${new Date(v.publishedAt).toLocaleString(lang === "he" ? "he-IL" : "en-GB")}`), h("button", { type: "button", class: "ghost", onclick: ev => confirmRestore(ev.target, v.version, root, msgBox) }, t("restore")))) : [h("li", {}, t("noVersions"))]);
  root.replaceChildren(h("div", { class: "grid" },
    h("section", { class: "card", "aria-labelledby": "edH" }, h("h2", { id: "edH" }, t("editing")), msgBox, fields, h("div", { class: "row" }, pub, status)),
    h("div", {}, h("section", { class: "card", "aria-labelledby": "pvH" }, h("h2", { id: "pvH" }, t("preview")), prev), h("section", { class: "card", "aria-labelledby": "vH" }, h("h2", { id: "vH" }, t("versions")), vlist))));
}

function safeHref(v) { try { const u = new URL(v); return ["https:", "mailto:", "tel:"].includes(u.protocol) ? u.href : null; } catch { return null; } }
function renderPreview(box) {
  box.replaceChildren();
  const imgId = Object.keys(schema).find(k => schema[k].type === "image");
  if (values.headline) box.append(h("h3", {}, values.headline));
  if (imgId && values[imgId]) { const img = h("img", { alt: "" }); box.append(img); loadBlob(values[imgId]).then(u => { if (u) img.src = u; }); }
  const linkId = Object.keys(schema).find(k => schema[k].type === "link"), href = linkId && values[linkId] ? safeHref(values[linkId]) : null;
  if (href) box.append(h("a", { class: "cta", href, rel: "noopener noreferrer", target: "_blank" }, href));
}
const blobCache = new Map();
async function loadBlob(assetId) {
  const key = `${current.tenantId}/${assetId}`; if (blobCache.has(key)) return blobCache.get(key);
  try { const blob = await api("GET", `${siteBase()}/assets/${encodeURIComponent(assetId)}/file`); const u = URL.createObjectURL(blob); blobCache.set(key, u); return u; } catch { return null; }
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
      await api("PUT", `${siteBase()}/assets/${init.assetId}/blob`, null, f);
      const fin = await api("POST", `${siteBase()}/assets/${init.assetId}/finalize`);
      if (fin.status !== "clean") { info.textContent = ""; msgBox.replaceChildren(banner("error", errText(fin.reason))); return; }
      values[id] = init.assetId; markDirty(id, setStatus, msgBox); await refresh(); info.textContent = t("imageOk"); say(t("imageOk")); previewFns.forEach(fn => fn());
    } catch (e) { info.textContent = ""; if (e.message !== "UNAUTH") msgBox.replaceChildren(banner("error", errText(e.code))); } finally { uploading--; file.value = ""; }
  });
  return h("div", { class: "field" }, h("label", { for: fid }, label(id, def)), holder, h("div", { class: "row" }, file, info), locked ? h("div", { class: "hint" }, t("protectedField")) : null);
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
renderLogin();
