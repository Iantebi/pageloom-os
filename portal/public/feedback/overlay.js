/* PageLoom visual review overlay. Loaded by loader.js only for a client holding a review session token.
 * - All of its UI lives in a closed shadow root: the site's CSS cannot restyle it and it cannot restyle the site.
 * - All text from the server or the client is written with textContent (no HTML parsing).
 * - It only ever talks to the Portal (data-api) with the scoped review token; it never changes the site's own content. */
(function () {
  "use strict";
  var me = document.currentScript;
  if (!me || window.__plReview) return;
  window.__plReview = true;
  var API = me.dataset.api, T = me.dataset.tenant, SITE = me.dataset.site, TOKEN = me.dataset.token;
  me.removeAttribute("data-token"); me.dataset.token = "";
  if (!API || !T || !SITE || !TOKEN) return;
  var BASE = "/api/tenants/" + encodeURIComponent(T) + "/sites/" + encodeURIComponent(SITE) + "/feedback";

  var LH = {
    review: "מצב משוב", exit: "יציאה ממצב משוב", round: "סבב", of: "מתוך", items: "הערות", none: "עדיין אין הערות. לחצו על כותרת, טקסט, תמונה או כפתור באתר.",
    pick: "לחצו על רכיב באתר כדי להוסיף הערה", type: "סוג הבקשה", replace: "להחליף", add: "להוסיף", remove: "להסיר", correct: "לתקן",
    comment: "מה צריך לשנות?", repl: "הטקסט החדש", images: "תמונות מצורפות", addImg: "הוספת תמונה", save: "נשמר", offline: "אין חיבור. הטקסט שמור במכשיר הזה ויישלח כשהחיבור יחזור.", unsent: "יש הערות שעדיין לא נשמרו בשרת. בדקו את החיבור ונסו שוב.", saving: "שומר…", del: "מחיקה", close: "סגירה",
    submit: "שליחת הסבב לצוות", confirm: "לאחר השליחה לא ניתן לערוך את הסבב. לשלוח?", confirmTitle: "שליחת הסבב לצוות", confirmYes: "שליחה", confirmNo: "חזרה לעריכה", sent: "הסבב נשלח. אין אפשרות לערוך אותו יותר.", locked: "הסבב ננעל",
    waiting: "ממתין לפתיחת הסבב הבא", noRound: "אין כרגע סבב פתוח", err: "משהו השתנה, נסו שוב", conflict: "ההערה עודכנה במקום אחר. נטענה הגרסה העדכנית.",
    session: "פג תוקף הקישור. חזרו אל הפורטל ופתחו אותו מחדש.", notfound: "לא נמצא בעמוד זה", page: "עמוד", uploading: "מעלה…", badImg: "התמונה לא התקבלה", empty: "אי אפשר לשלוח סבב ריק", ok: "בוצע", pickNone: "לא נמצא רכיב לבחירה כאן. לחצו על טקסט, תמונה או כפתור.",
    collapse: "קיפול", expand: "הרחבה", image: "תמונה", imgType: "אפשר להעלות רק תמונה (JPG, PNG או WebP).", imgWait: "התמונה עדיין לא עלתה. היא תישלח כשהחיבור יחזור; אל תסגרו את הדף.", gotIt: "הבנתי", dropped: "הסבב כבר נסגר ולא כל ההערות נשלחו. זה הטקסט שלא נשלח: ", imgBig: "התמונה גדולה מדי (עד 5MB).", imgQuota: "הגעתם למכסת התמונות. מחקו תמונה ונסו שוב.", imgNet: "ההעלאה נחסמה או נכשלה. בדקו את החיבור ונסו שוב; אם זה חוזר, פנו לצוות."
  }, LE = {
    review: "Feedback mode", exit: "Leave feedback mode", round: "Round", of: "of", items: "Notes", none: "No notes yet. Click a heading, text, image or button on the site.",
    pick: "Click an element on the site to add a note", type: "Request type", replace: "Replace", add: "Add", remove: "Remove", correct: "Correct",
    comment: "What should change?", repl: "New text", images: "Attached images", addImg: "Add image", save: "Saved", offline: "No connection. Your text is kept on this device and will be sent when you are back online.", unsent: "Some notes are not saved on the server yet. Check your connection and try again.", saving: "Saving…", del: "Delete", close: "Close",
    submit: "Send this round to the team", confirm: "After sending, this round can no longer be edited. Send it?", confirmTitle: "Send this round to the team", confirmYes: "Send", confirmNo: "Back to editing", sent: "Round sent. It can no longer be edited.", locked: "Round locked",
    waiting: "Waiting for the next round to open", noRound: "No round is open right now", err: "Something changed, please try again", conflict: "This note was changed elsewhere. The latest version was loaded.",
    session: "This link has expired. Go back to the portal and open it again.", notfound: "Not found on this page", page: "Page", uploading: "Uploading…", badImg: "The image was not accepted", empty: "A round cannot be empty", ok: "Done", pickNone: "Nothing selectable here. Click text, an image or a button.",
    collapse: "Collapse", expand: "Expand", image: "Image", imgType: "Only images can be uploaded (JPG, PNG or WebP).", imgWait: "The image has not uploaded yet. It will be sent when you are back online; keep this page open.", gotIt: "Got it", dropped: "The round has closed and not every note was sent. Unsent text: ", imgBig: "The image is too large (up to 5MB).", imgQuota: "Image quota reached. Delete an image and try again.", imgNet: "The upload was blocked or failed. Check your connection and try again; if it repeats, contact the team."
  };
  /* Language follows the page and can change while the overlay is open (language switch on the site). */
  var he = false, L = LE;
  function syncLang() { he = /^he/i.test(document.documentElement.lang || navigator.language || ""); L = he ? LH : LE; if (typeof host !== "undefined") host.style.direction = he ? "rtl" : "ltr"; }
  syncLang();

  /* ---------- API ---------- */
  function call(method, path, body, raw) {
    var h = { Authorization: "Bearer " + TOKEN };
    if (body && !raw) h["Content-Type"] = "application/json";
    if (raw) h["Content-Type"] = "application/octet-stream";
    return fetch(API + path, { method: method, headers: h, body: raw ? raw : body ? JSON.stringify(body) : undefined, cache: "no-store", credentials: "omit" }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (r.status === 401) { dead = true; render(); }
        if (!r.ok) { var e = new Error((j.error && j.error.code) || "ERROR"); e.code = e.message; e.status = r.status; throw e; }
        return j.data;
      });
    });
  }
  function fetchBlobUrl(path) {
    return fetch(API + path, { headers: { Authorization: "Bearer " + TOKEN }, cache: "no-store", credentials: "omit" }).then(function (r) { return r.ok ? r.blob() : null; }).then(function (b) { return b ? URL.createObjectURL(b) : null; });
  }

  /* ---------- state ---------- */
  var dead = false, on = true, /* opened from the Portal link: selection is armed at once */ roundNo = 0, round = null, maxRounds = 2, items = [], sel = null, hover = null, timers = {}, saveState = "", flash = "", confirming = false, confirmFocus = false, confirmNoBtn = null;
  function open() { return round && round.status === "open"; }

  /* ---------- element identity (stable across reloads, survives most edits) ---------- */
  var PICK = "h1,h2,h3,h4,h5,h6,p,img,picture,a,button,li,blockquote,figure,section,header,footer,nav,label,td,th,[data-pl-id]";
  function hash(s) { var h = 5381; for (var i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36); }
  function bgOf(c) { try { var b = getComputedStyle(c).backgroundImage; return b && b !== "none" && /url\(/.test(b) ? b : ""; } catch (x) { return ""; } }
  function lbl(l) { return l.textSnapshot || (l.imageSrc ? L.image + " " + l.imageSrc.split("/").pop().slice(0, 40) : l.tag); }
  function txt(el) { return (el.innerText || el.textContent || "").replace(/\s+/g, " ").trim(); }
  function anchor(el) { for (var a = el.parentElement; a; a = a.parentElement) if (a.id && /^[A-Za-z][\w:.-]{0,60}$/.test(a.id)) return a; return document.body; }
  function fingerprint(el) {
    var a = anchor(el), tag = el.tagName.toLowerCase(), same = a.querySelectorAll(tag), ord = Array.prototype.indexOf.call(same, el);
    var src = tag === "img" ? (el.getAttribute("src") || "") : txt(el).slice(0, 120) || bgOf(el);
    return ((a.id || "body") + "|" + tag + "|" + ord + "|" + hash(src)).slice(0, 200);
  }
  function locate(loc) {
    if (loc.page !== location.pathname) return null;
    if (loc.elementId) { try { var e = document.querySelector('[data-pl-id="' + loc.elementId.replace(/["\\]/g, "") + '"]'); if (e) return e; } catch (x) { /* fall through */ } }
    var extra = /^[a-z][a-z0-9-]{0,30}$/.test(loc.tag) ? "," + loc.tag : "";
    var all = document.querySelectorAll(PICK + extra);
    for (var i = 0; i < all.length; i++) if (!host.contains(all[i]) && all[i].tagName.toLowerCase() === loc.tag && fingerprint(all[i]) === loc.fingerprint) return all[i];
    return null;
  }
  function locatorOf(el) {
    var tag = el.tagName.toLowerCase(), id = el.closest("[data-pl-id]"), l = { page: location.pathname, tag: tag, fingerprint: fingerprint(el) };
    if (id && /^[A-Za-z0-9_.:-]{1,120}$/.test(id.getAttribute("data-pl-id"))) l.elementId = id.getAttribute("data-pl-id");
    var t = txt(el); if (t) l.textSnapshot = t.slice(0, 300);
    if (tag !== "img") { var bm = /url\(["']?([^"')]+)["']?\)/.exec(bgOf(el)); if (bm && bm[1].length <= 500 && !/^data:/.test(bm[1])) l.imageSrc = bm[1]; }
    if (tag === "img") { var s = el.currentSrc || el.getAttribute("src") || ""; if (s && s.length <= 500 && !/^data:/.test(s)) l.imageSrc = s; }
    return l;
  }

  /* ---------- shadow UI ---------- */
  var host = document.createElement("div");
  host.setAttribute("data-pl-overlay", "");
  host.style.cssText = "all:initial;position:absolute;top:0;left:0;width:0;height:0;z-index:2147483646;direction:" + (he ? "rtl" : "ltr");
  var root = host.attachShadow({ mode: "closed" });
  var style = document.createElement("style");
  style.textContent =
    ":host{all:initial}*{box-sizing:border-box;font-family:system-ui,Arial,sans-serif}" +
    ".fab{position:fixed;inset-block-end:16px;inset-inline-end:16px;display:flex;gap:8px;align-items:center;background:#1d2433;color:#fff;border:0;border-radius:999px;padding:12px 18px;font-size:15px;cursor:pointer;box-shadow:0 4px 16px #0005;min-height:44px}" +
    ".fab[aria-pressed=true]{background:#c8553d}" +
    ".panel{position:fixed;top:0;bottom:0;width:min(380px,100vw);background:#fff;color:#1d2433;box-shadow:-4px 0 20px #0004;display:flex;flex-direction:column;font-size:15px}" +
    ".panel.c .bd,.panel.c .ft{display:none}" +
    ".panel.l{left:0;right:auto;box-shadow:4px 0 20px #0004}.panel.r{right:0;left:auto}" +
    "@media(max-width:600px){.panel{top:auto;left:0;right:0;max-height:68vh;width:100vw;border-radius:14px 14px 0 0}}" +
    ".hd{padding:12px 14px;background:#f3efe9;display:flex;justify-content:space-between;align-items:center;gap:8px}.hd b{font-size:15px}" +
    ".bd{padding:12px 14px;overflow:auto;flex:1;display:flex;flex-direction:column;gap:10px}.ft{padding:12px 14px;border-top:1px solid #ddd;display:flex;flex-direction:column;gap:6px}" +
    "button,select,textarea{font-size:15px}button.b{min-height:44px;border-radius:8px;border:1px solid #1d2433;background:#fff;color:#1d2433;padding:6px 12px;cursor:pointer}" +
    "button.p{background:#1d2433;color:#fff}button.d{border-color:#b3261e;color:#b3261e}button:disabled{opacity:.5;cursor:default}" +
    "textarea,select{width:100%;border:1px solid #888;border-radius:8px;padding:8px;min-height:44px}textarea{min-height:84px}" +
    "label{display:flex;flex-direction:column;gap:4px;font-weight:600}.row{display:flex;gap:8px;flex-wrap:wrap}" +
    ".it{display:flex;gap:10px;align-items:flex-start;border:1px solid #ddd;border-radius:10px;padding:8px;cursor:pointer;background:#fff;text-align:start;width:100%}" +
    ".it small{color:#555;display:block}.n{flex:none;min-width:28px;height:28px;border-radius:50%;background:#c8553d;color:#fff;display:inline-flex;align-items:center;justify-content:center;font-weight:700;font-size:13px}" +
    ".pin{position:absolute;min-width:26px;height:26px;border-radius:50%;background:#c8553d;color:#fff;border:2px solid #fff;font-size:13px;font-weight:700;display:flex;align-items:center;justify-content:center;cursor:pointer;box-shadow:0 2px 6px #0006;padding:0}" +
    ".box{position:absolute;pointer-events:none;outline:3px solid #c8553d;background:#c8553d22;border-radius:4px}" +
    ".dlgbk{position:fixed;inset:0;background:#0007;display:flex;align-items:center;justify-content:center;padding:16px;z-index:5}.dlg{background:#fff;color:#1d2433;border-radius:14px;padding:20px;max-width:360px;width:100%;box-shadow:0 8px 30px #0006;display:flex;flex-direction:column;gap:12px}.dlg h2{margin:0;font-size:17px}.dlg p{margin:0;line-height:1.5}.dlg .row{justify-content:flex-end}" +
    ".msg{padding:8px 10px;border-radius:8px;background:#fff4d6}.err{background:#fde7e5}.st{font-size:13px;color:#555}.th{display:flex;gap:6px;flex-wrap:wrap}.th img{width:56px;height:56px;object-fit:cover;border-radius:6px;border:1px solid #ccc}";
  root.appendChild(style);
  var layer = el("div", {}), ui = el("div", {});
  root.appendChild(layer); root.appendChild(ui);

  function el(tag, attrs, kids) {
    var e = document.createElement(tag);
    for (var k in (attrs || {})) { if (k === "text") e.textContent = attrs[k]; else if (k === "class") e.className = attrs[k]; else if (/^on/.test(k)) e.addEventListener(k.slice(2), attrs[k]); else e.setAttribute(k, attrs[k]); }
    (kids || []).forEach(function (c) { if (c) e.appendChild(typeof c === "string" ? document.createTextNode(c) : c); });
    return e;
  }

  var hadSel = false, shownSel = null, collapsed = false, roomed = "", origMargin = null, ROOM = 380;
  // asked of the media query, not of innerWidth: on a phone innerWidth grows with the content, so a turned phone still looked wide
  var phone = window.matchMedia("(max-width:600px)");
  function isPhone() { return phone.matches; }
  /* Desktop: the site is narrowed (margin on <html>) so the panel sits BESIDE it and every element stays reachable. Undone on leave/close/mobile. */
  function makeRoom(side) {
    var de = document.documentElement, want = on && !isPhone() ? side : "";
    if (want === roomed) return;
    if (roomed && origMargin) { de.style.removeProperty("margin-left"); de.style.removeProperty("margin-right"); if (origMargin.l) de.style.marginLeft = origMargin.l; if (origMargin.r) de.style.marginRight = origMargin.r; }
    roomed = want;
    if (!want) return;
    origMargin = { l: de.style.marginLeft, r: de.style.marginRight };
    de.style.setProperty(want === "l" ? "margin-left" : "margin-right", ROOM + "px", "important");
  }
  /* Hebrew: panel on the left; English: on the right. Flips only if the chosen element would be hidden behind it. Mobile: bottom sheet, element scrolled into the top part. */
  function placeFor(t) {
    var side = he ? "l" : "r", mobile = isPhone();
    if (!t) return side;
    var r = t.getBoundingClientRect();
    if (shownSel !== sel) {
      shownSel = sel;
      if (mobile) { if (r.top < 0 || r.bottom > window.innerHeight * 0.3) window.scrollBy(0, r.top - 70); }
      else if (r.top < 0 || r.bottom > window.innerHeight) t.scrollIntoView({ block: "center" });
      r = t.getBoundingClientRect();
    }
    return side;
  }
  function render() {
    syncLang(); makeRoom(he ? "l" : "r");
    if (!isPhone() || sel) collapsed = false;
    if (sel) { var cur = locate(sel.locator); if (cur) hover = cur; } else if (hadSel) { hover = null; shownSel = null; }
    hadSel = !!sel;
    ui.replaceChildren();
    var fab = el("button", { class: "fab", type: "button", "aria-pressed": String(on), onclick: function () { on = !on; if (!on) { sel = null; hover = null; } render(); } },
      [el("span", { text: on ? L.exit : L.review }), items.length ? el("span", { class: "n", text: String(items.length) }) : null]);
    ui.appendChild(fab);
    if (!on) { layer.replaceChildren(); return; }
    var p = el("div", { class: "panel " + placeFor(sel ? locate(sel.locator) : null) + (collapsed ? " c" : ""), role: "dialog", "aria-label": L.review });
    var hd = el("div", { class: "hd" }, [el("b", { text: round ? L.round + " " + round.number + " " + L.of + " " + maxRounds : L.noRound }), isPhone() && !sel ? el("button", { class: "b", type: "button", text: collapsed ? L.expand : L.collapse, onclick: function () { collapsed = !collapsed; render(); } }) : null, el("button", { class: "b", type: "button", text: L.close, onclick: function () { on = false; sel = null; render(); } })]);
    var bd = el("div", { class: "bd" });
    if (dead) bd.appendChild(el("div", { class: "msg err", text: L.session }));
    else if (!round) bd.appendChild(el("div", { class: "msg", text: L.noRound }));
    else if (sel) bd.appendChild(editor());
    else {
      if (flash) bd.appendChild(el("div", { class: "msg", role: "status", text: flash }));
      if (lost.length) bd.appendChild(el("div", { class: "msg err", role: "status" }, [el("div", { text: L.dropped + lost.map(function (l) { return l.text; }).join(" · ") }),
        el("button", { class: "b", type: "button", text: L.gotIt, onclick: function () { lost.forEach(function (l) { forget(l.k); }); lost = []; render(); } })]));
      if (!open()) bd.appendChild(el("div", { class: "msg", text: L.locked + ". " + (roundNo >= maxRounds ? "" : L.waiting) }));
      else bd.appendChild(el("div", { class: "st", text: L.pick }));
      if (!items.length) bd.appendChild(el("div", { class: "st", text: L.none }));
      items.forEach(function (it) {
        var found = locate(it.locator);
        bd.appendChild(el("button", { class: "it", type: "button", onclick: function () { sel = it; if (found) found.scrollIntoView({ block: "center", behavior: "smooth" }); render(); } },
          [el("span", { class: "n", text: String(it.number) }), el("span", {}, [el("span", { text: L[it.type] + (it.comment ? ": " + it.comment.slice(0, 80) : "") }), el("small", { text: found ? lbl(it.locator).slice(0, 60) : L.notfound + " (" + L.page + " " + it.locator.page + ")" })])]));
      });
    }
    p.appendChild(hd); p.appendChild(bd);
    if (round && !dead && !sel && open()) {
      p.appendChild(el("div", { class: "ft" }, [el("button", { class: "b p", type: "button", text: L.submit, onclick: submit })]));
    }
    ui.appendChild(p);
    if (confirming) { ui.appendChild(confirmDialog()); if (confirmFocus) { confirmFocus = false; confirmNoBtn.focus(); } } // the safe choice has focus the moment the box appears
    drawPins();
  }

  /* In-page confirmation (replaces the browser's own confirm box, so the wording and look stay PageLoom's). Escape and the backdrop cancel; Tab stays inside. */
  function confirmDialog() {
    var yes = el("button", { class: "b p", type: "button", text: L.confirmYes, onclick: doSubmit });
    var no = el("button", { class: "b", type: "button", text: L.confirmNo, onclick: cancelConfirm });
    var dlg = el("div", { class: "dlg", role: "alertdialog", "aria-modal": "true", "aria-labelledby": "plcT", "aria-describedby": "plcD" },
      [el("h2", { id: "plcT", text: L.confirmTitle }), el("p", { id: "plcD", text: L.confirm }), el("div", { class: "row" }, [no, yes])]);
    var bk = el("div", { class: "dlgbk", onclick: function (e) { if (e.target === bk) cancelConfirm(); } }, [dlg]);
    dlg.addEventListener("keydown", function (e) {
      if (e.key === "Escape") { e.stopPropagation(); e.preventDefault(); cancelConfirm(); }
      else if (e.key === "Tab") { var inRoot = root.activeElement, first = no, last = yes; if (e.shiftKey && inRoot === first) { e.preventDefault(); last.focus(); } else if (!e.shiftKey && inRoot === last) { e.preventDefault(); first.focus(); } }
    });
    confirmNoBtn = no;
    return bk;
  }
  function cancelConfirm() { confirming = false; render(); }
  document.addEventListener("keydown", function (e) { if (confirming && e.key === "Escape") { e.stopPropagation(); e.preventDefault(); cancelConfirm(); } }, true); // also when focus is outside the box

  function editor() {
    var it = sel, wrap = el("div", { style: "display:flex;flex-direction:column;gap:10px" }), ro = !open() || submitting;
    var type = el("select", { "aria-label": L.type }), comment = el("textarea", { "aria-label": L.comment }), repl = el("textarea", { "aria-label": L.repl });
    ["replace", "add", "remove", "correct"].forEach(function (t) { var o = el("option", { value: t, text: L[t] }); if (it.type === t) o.selected = true; type.appendChild(o); });
    comment.value = it.comment || ""; repl.value = it.replacementText || "";
    [type, comment, repl].forEach(function (f) { f.disabled = ro; });
    var st = el("div", { class: "st", role: "status", "aria-live": "polite", text: saveState });
    var replLabel = el("label", {}, [L.repl, repl]); replLabel.hidden = it.type === "remove";
    if (waiting.some(function (w) { return w.it === it; })) st.textContent = L.imgWait;
    function changed() { replLabel.hidden = type.value === "remove"; it.type = type.value; it.comment = comment.value; it.replacementText = repl.value; schedule(it, st); }
    type.addEventListener("change", changed); comment.addEventListener("input", changed); repl.addEventListener("input", changed);
    var thumbs = el("div", { class: "th" });
    function drawThumbs() {
      thumbs.replaceChildren();
      (it.attachments || []).forEach(function (id) {
        var img = el("img", { alt: "" }); thumbs.appendChild(img);
        fetchBlobUrl(BASE + "/attachments/" + id + "/file").then(function (u) { if (u) img.src = u; });
        if (!ro) thumbs.appendChild(el("button", { class: "b d", type: "button", text: "×", "aria-label": L.del, onclick: function () { it.attachments = it.attachments.filter(function (x) { return x !== id; }); drawThumbs(); schedule(it, st, true); } }));
      });
    }
    drawThumbs();
    var file = el("input", { type: "file", accept: "image/png,image/jpeg,image/webp", style: "display:none" });
    file.addEventListener("change", function () {
      var f = file.files[0]; if (!f) return;
      if (!/^image\//.test(f.type)) { st.textContent = L.imgType; file.value = ""; return; }
      if (f.size > 5 * 1024 * 1024) { st.textContent = L.imgBig; file.value = ""; return; }
      st.textContent = L.uploading;
      uploads++;
      upload(f).then(function (id) { if (it.gone) return; it.attachments = (it.attachments || []).concat(id); drawThumbs(); schedule(it, st, true); }).catch(function (e) {
        var c = e && e.code;
        if (it.gone) return;
        if (offline(e)) { waiting.push({ it: it, f: f }); st.textContent = L.imgWait; return; }
        st.textContent = c === "TOO_LARGE" ? L.imgBig : c === "QUOTA_EXCEEDED" || c === "TOO_MANY_OPEN_UPLOADS" ? L.imgQuota : L.badImg;
      }).then(function () { uploads--; file.value = ""; });
    });
    var add = el("button", { class: "b", type: "button", text: L.addImg, onclick: function () { file.click(); } }); add.disabled = ro || (it.attachments || []).length >= 5;
    var del = el("button", { class: "b d", type: "button", text: L.del, onclick: function () {
      waiting = waiting.filter(function (w) { return w.it !== it; }); it.gone = true; clearTimeout(timers[it.k]); sel = null; // a note still waiting to be saved, or being saved, must not come back
      if (!it.id) {
        if (it.busy) { items = items.filter(function (x) { return x !== it; }); removals.push(it.busy); return render(); }
        if (!it.first) { if (it.k) forget(it.k); items = items.filter(function (x) { return x !== it; }); return render(); } // never sent
        it.id = it.cid; it.unconfirmed = true; items = items.filter(function (x) { return x !== it; });
      }
      removals.push(remove(it));
    } }); del.disabled = ro;
    var back = el("button", { class: "b", type: "button", text: L.close, onclick: function () { flushNow(it).then(function () { if (sel === it) sel = null; render(); }); } });
    wrap.appendChild(el("div", { class: "row" }, [el("span", { class: "n", text: String(it.number) }), el("small", { text: lbl(it.locator).slice(0, 80) })]));
    [el("label", {}, [L.type, type]), el("label", {}, [L.comment, comment]), replLabel, el("div", {}, [el("b", { text: L.images }), thumbs, add, file]), st, el("div", { class: "row" }, [back, del])].forEach(function (c) { wrap.appendChild(c); });
    return wrap;
  }

  /* ---------- autosave: every edit is saved to the server as a draft item; the revision check stops two tabs overwriting each other ---------- */
  function clean(s) { return String(s || "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim(); }
  function body(it) {
    var b = { type: it.type, locator: it.locator, comment: clean(it.comment), attachments: it.attachments || [] };
    if (it.type !== "remove" && clean(it.replacementText)) b.replacementText = clean(it.replacementText);
    return b;
  }
  /* Unsent edits are also kept in this browser's storage for this site (text and image references only, never a token; a week at most), written on every keystroke and removed only when the server has confirmed them, so a
   * network drop, a refresh or a closed browser loses nothing. They are sent again on reconnect and on a timer; closing the tab while some are unsent asks first. */
  var PKEY = "plfb:" + T + ":" + SITE;
  var KEEP_MS = 7 * 24 * 3600 * 1000;
  // one entry per draft, so tabs never rewrite each other's drafts
  var unstored = {}; // drafts the browser refused to store (storage blocked or full): kept in this tab, so leaving still asks first
  function pending() {
    var p = {};
    try {
      for (var i = localStorage.length - 1; i >= 0; i--) {
        var n = localStorage.key(i); if (!n || n.indexOf(PKEY + ":") !== 0) continue;
        var k = n.slice(PKEY.length + 1), d = JSON.parse(localStorage.getItem(PKEY + ":" + k));
        if (d && Date.now() - d.at < KEEP_MS) p[k] = d; else localStorage.removeItem(PKEY + ":" + k);
      }
    } catch (x) { /* storage blocked */ }
    Object.keys(unstored).forEach(function (k) { p[k] = unstored[k]; }); // newer than anything storage still holds
    return p;
  }
  function keep(k, d) { try { localStorage.setItem(PKEY + ":" + k, JSON.stringify(d)); delete unstored[k]; } catch (x) { unstored[k] = d; } }
  function forget(k) { delete unstored[k]; try { localStorage.removeItem(PKEY + ":" + k); } catch (x) { /* storage blocked */ } }
  function hasContent(it) { return !!(clean(it.comment) || clean(it.replacementText) || it.type === "remove" || (it.attachments || []).length); }
  function canon(v) { return JSON.stringify(v, function (k, x) { return x && typeof x === "object" && !Array.isArray(x) ? Object.keys(x).sort().reduce(function (o, n) { o[n] = x[n]; return o; }, {}) : x; }); }
  function same(a, b) { return canon(body(a)) === canon(body(b)); }
  var TAB; // this tab; the lock it holds for its lifetime tells other tabs that its drafts are not abandoned
  function uuid() { return "10000000-1000-4000-8000-100000000000".replace(/[018]/g, function (c) { return (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16); }); }
  /* The server holds a different version that this tab did not write. Neither is thrown away: this tab's text becomes a note of its own. */
  function fork(it) { if (it.k) forget(it.k); items = items.filter(function (x) { return x !== it; }); var c = { id: null, number: "\u2022", type: it.type, locator: it.locator, comment: it.comment, replacementText: it.replacementText, attachments: (it.attachments || []).slice(), revision: 0 }; flash = L.conflict; stash(c); return c; }
  function stash(it) {
    if (it.gone || (!it.id && !hasContent(it))) return;
    it.k = it.k || "d-" + uuid(); // one draft per tab and note: another tab confirming its own draft cannot erase this one
    if (!it.id && items.indexOf(it) < 0) items.push(it); // listed at once, so it stays visible and is retried even if the server is unreachable
    if (!it.id) it.cid = it.cid || uuid();
    var b = body(it); b.id = it.id || null; b.cid = it.cid; b.first = it.first; b.at = Date.now(); b.sent = it.sent; b.prior = it.prior; b.n = roundNo; b.revision = it.revision; b.own = TAB; keep(it.k, b);
  }
  function show(text, st, it) { if (sel && sel !== it) return; saveState = text;
    if (text === L.offline && waiting.some(function (w) { return w.it === sel; })) text = L.imgWait; // a text retry must not hide that a picture is still waiting
    var e = st && st.isConnected ? st : root.querySelector(".st[aria-live]"); if (e) e.textContent = text; }
  function schedule(it, st, now) { stash(it); show(L.saving, st, it); clearTimeout(timers[it.k]); timers[it.k] = setTimeout(function () { flushNow(it, st); }, now ? 0 : 700); }
  /* One request per note at a time, so a slow network cannot create a note twice or collide with its own revision. Resolves true when the server has the text. */
  function flushNow(it, st) {
    clearTimeout(timers[it.k]);
    if (!open() || it.gone) return Promise.resolve(true);
    if (it.busy) return it.busy.then(function () { return flushNow(it, st); });
    if (!it.id && !hasContent(it)) { if (it.k) { forget(it.k); items = items.filter(function (x) { return x !== it; }); } show("", st, it); return Promise.resolve(true); } // the server refuses empty notes
    var sent = canon(body(it));
    if (it.id && sent === it.saved && (!it.sent || it.sent === it.saved) && !it.prior) { /* after a lost answer the server may hold something else, so it is asked again */ if (it.k) forget(it.k); return Promise.resolve(true); }
    if (it.sent && it.sent !== it.saved) it.prior = it.sent; // the answer to that one never arrived
    it.sent = sent; if (!it.id) it.first = it.first || sent; stash(it);
    var b = body(it);
    if (it.id) b.expectedRevision = it.revision; else b.clientId = it.cid;
    var isNew = !it.id;
    it.busy = call(it.id ? "PUT" : "POST", BASE + "/rounds/" + roundNo + "/items" + (it.id ? "/" + it.id : ""), b).then(function (r) {
      if (!it.id) { it.id = r.id; it.number = r.number; if (items.indexOf(it) < 0) items.push(it); }
      it.revision = r.revision; it.saved = r.replayed ? canon(body(r)) : sent; it.busy = null; it.prior = undefined;
      if (it.gone) return isNew ? remove(it) : true; // an existing note was already deleted by the button
      // an earlier create had arrived and the note was changed elsewhere since: keep both
      if (r.replayed && r.revision !== 1 && canon(body(it)) !== it.saved) return keepBoth(it);
      if (canon(body(it)) === it.saved) { forget(it.k); show(L.save, st, it); return true; }
      stash(it); return flushNow(it, st); // typed while the request was on its way
    }).catch(function (e) {
      it.busy = null;
      if (it.gone) { if (!isNew) return true; it.id = it.cid; it.unconfirmed = true; return remove(it); } // deleted by the button; a create may still have arrived
      if (e.status === 404 && !isNew) return keepBoth(it); // deleted elsewhere while this tab still held newer text
      if (e.code === "ITEM_DELETED") { // deleted elsewhere: an unchanged note goes, newer text is kept as a note of its own
        if (canon(body(it)) !== it.first) return keepBoth(it);
        forget(it.k); items = items.filter(function (x) { return x !== it; }); sel = null; flash = L.conflict; render(); return false;
      }
      // false: a round is never submitted right after a conflict; reload() decides what to keep (see recover) and the reviewer sees it first
      if (e.code === "REVISION_CONFLICT") { return reload().then(function () { sel = null; render(); return false; }); }
      show(e.code === "ROUND_LOCKED" ? L.locked : L.offline, st, it); return false;
    });
    return it.busy;
  }
  var removals = []; // deletions still on their way; a round is not submitted before they are done
  function remove(it) {
    return call("DELETE", BASE + "/rounds/" + roundNo + "/items/" + it.id).catch(function (e) { if (e.status !== 404) throw e; }) // already gone
      .then(function () { if (it.k) forget(it.k); items = items.filter(function (x) { return x.id !== it.id; }); render(); return true; })
      .catch(function () { it.gone = false; if (it.unconfirmed) { it.id = null; it.unconfirmed = false; } if (items.indexOf(it) < 0) items.push(it); flash = L.err; render(); return false; });
  }
  function keepBoth(it) { var c = fork(it); sel = null; return flushNow(c).then(function () { render(); return false; }); }
  /* After the server's list is loaded: bring back whatever it never confirmed. */
  var lost = []; // drafts a closed round can no longer take: shown until the reviewer dismisses them
  function unsent() { var p = pending(); return Object.keys(p).filter(function (k) { return p[k].own === TAB && !lost.some(function (l) { return l.k === k; }); }); }
  function recover() {
    if (!navigator.locks) return flushAll(adopt([]));
    return navigator.locks.request(PKEY + ":recover", function () {
      return navigator.locks.query().then(function (q) { return { back: adopt(q.held.map(function (l) { return l.name; })) }; });
    }).then(function (r) { return flushAll(r.back); });
  }
  function flushAll(back) { return Promise.all(back.map(function (it) { return flushNow(it); })); }
  function adopt(held) {
    var p = pending(), back = [], claimed = [];
    lost = [];
    Object.keys(p).forEach(function (k) {
      var d = p[k];
      if (d.own !== TAB && held.indexOf("plfb-tab:" + d.own) >= 0) return; // another open tab is still working on it
      // a round that closed meanwhile cannot take the text any more: show it once instead of dropping it quietly
      if (d.n < roundNo || (d.n === roundNo && !open())) {
        var text = [d.comment, d.replacementText].filter(Boolean).join(" / "), same2 = items.some(function (x) { return (x.id === d.id || x.id === d.cid) && same(x, d); });
        if (same2 || !hasContent(d)) return forget(k);
        return lost.push({ k: k, text: text || L[d.type] + ": " + lbl(d.locator) }); // a removal or a picture without words is still the reviewer's work
      }
      if (d.n !== roundNo) return;
      var it = null;
      // only an identity match: the note's own id, or the id this tab chose for a create whose answer was lost
      for (var i = 0; i < items.length; i++) { var x = items[i]; if (x.id === (d.id || d.cid) || x.k === k) { it = x; break; } }
      if (it && same(it, d)) return forget(k);
      var copy = { k: k, type: d.type, locator: d.locator, comment: d.comment, replacementText: d.replacementText || "", attachments: d.attachments || [] };
      if (d.id && !it) return back.push(fork(copy)); // deleted elsewhere: the unsent text stays, as a new note
      // a newer revision is ours when it holds exactly what this tab sent last (the answer was lost); anything else was written elsewhere
      // a second draft of the same note (another tab) also becomes a note of its own
      var elsewhere = !!(it && it.id && (claimed.indexOf(it) >= 0 || (it.revision !== (d.id ? d.revision : 1) && canon(body(it)) !== d.sent && canon(body(it)) !== d.prior)));
      // written elsewhere: the server's note stays as it is, this tab's text goes into a new one
      if (elsewhere) return back.push(fork(copy));
      if (!it) { it = { id: null, number: "•", locator: d.locator, revision: 0, cid: d.cid, first: d.first }; items.push(it); }
      it.type = d.type; it.comment = d.comment; it.replacementText = d.replacementText || ""; it.attachments = d.attachments || []; it.k = k; it.sent = d.sent; it.prior = d.prior;
      claimed.push(it); back.push(it);
      stash(it); // ours now, before another tab looks
    });
    return back;
  }
  function retry() {
    if (!dead) sendWaiting();
    if (dead || !open() || !unsent().length) return;
    Promise.all(items.filter(function (it) { return it.k && pending()[it.k] && !it.busy; }).map(function (it) { return flushNow(it); })).then(function (r) {
      if (r.length && !unsent().length) { saveState = L.save; if (flash === L.unsent) flash = ""; if (!sel) render(); else { var st = root.querySelector("[role=status]"); if (st) st.textContent = L.save; } }
    });
  }
  window.addEventListener("online", retry);
  window.addEventListener("beforeunload", function (e) { if (uploads || waiting.length || unsent().length) { e.preventDefault(); e.returnValue = ""; } });
  setInterval(retry, 5000);
  var submitting = false;
  var uploads = 0; // images on their way right now
  var waiting = [], sending = false; // images not uploaded yet, kept in memory until they are
  // no status: the request never got an answer. A file the scanner refused is never sent again.
  function offline(e) { return e.code !== "REJECTED" && (!navigator.onLine || !e.status || e.status >= 500 || e.status === 429 || e.status === 408); }
  function sendWaiting() {
    if (sending || !waiting.length || !open()) return;
    var w = waiting[0]; sending = true;
    upload(w.f).then(function (id) { waiting = waiting.filter(function (x) { return x !== w; }); if (w.it.gone) return; w.it.attachments = (w.it.attachments || []).concat(id); schedule(w.it, null, true); render(); })
      .catch(function (e) { if (!offline(e)) { waiting = waiting.filter(function (x) { return x !== w; }); flash = L.badImg; render(); } })
      .then(function () { sending = false; });
  }
  function upload(f) {
    return call("POST", BASE + "/attachments", { size: f.size }).then(function (init) {
      var put = init.upload ? fetch(init.upload.url, { method: init.upload.method || "PUT", headers: init.upload.headers, body: f, cache: "no-store", credentials: "omit" }).then(function (r) { if (!r.ok) { var u = new Error("UPLOAD"); u.code = "UPLOAD"; u.status = r.status; throw u; } }, function () { var n = new Error("NETWORK"); n.code = "NETWORK"; throw n; })
        : call("PUT", BASE + "/attachments/" + init.assetId + "/blob", null, f);
      // Give the slot back when an attempt is over for good (best effort: the server also ages slots out). Never while a finalize may still be running.
      function release() { call("DELETE", BASE + "/attachments/" + init.assetId).catch(function () {}); }
      return put.catch(function (e) { release(); throw e; }).then(function () { return call("POST", BASE + "/attachments/" + init.assetId + "/finalize"); }).then(function (fin) { if (fin.status !== "clean") { if (fin.status === "scan_failed") release(); var rj = new Error("REJECTED"); rj.code = "REJECTED"; throw rj; } return init.assetId; });
    });
  }

  /* ---------- pins and picking ---------- */
  function drawPins() {
    layer.replaceChildren();
    if (!on) return;
    var sx = window.pageXOffset, sy = window.pageYOffset;
    items.forEach(function (it) {
      var t = locate(it.locator); if (!t) return;
      var r = t.getBoundingClientRect(); if (!r.width && !r.height) return;
      var pin = el("button", { class: "pin", type: "button", text: String(it.number), "aria-label": L.items + " " + it.number, onclick: function (e) { e.stopPropagation(); sel = it; render(); } });
      pin.style.top = (r.top + sy - 10) + "px"; pin.style.left = (he ? r.right + sx - 16 : r.left + sx - 10) + "px";
      layer.appendChild(pin);
    });
    if (hover) { var q = hover.getBoundingClientRect(), b = el("div", { class: "box" }); b.style.cssText = "top:" + (q.top + sy) + "px;left:" + (q.left + sx) + "px;width:" + q.width + "px;height:" + q.height + "px"; layer.appendChild(b); }
  }
  /* Pictures: <img>, or an element whose look is a CSS background image (hero sections), even when an empty overlay div sits on top. Text above wins. */
  function pickMedia(e, n) {
    var st = typeof e.clientX === "number" && document.elementsFromPoint ? document.elementsFromPoint(e.clientX, e.clientY) : [n];
    for (var i = 0; i < st.length; i++) {
      var c = st[i]; if (c === host || host.contains(c)) continue;
      if (c === document.documentElement || c === document.body) break;
      if (ownText(c)) return null;
      if (/^(img|picture|video|canvas)$/i.test(c.tagName) || bgOf(c)) return c;
    }
    /* Pictures the browser does not hit-test (pointer-events:none, or covered by decorative layers/pseudo-elements): pick the smallest visible picture under the pointer. */
    var best = null, ba = 1e12, imgs = document.querySelectorAll("img,picture,video,canvas");
    for (var j = 0; j < imgs.length; j++) {
      var im = imgs[j]; if (host.contains(im)) continue;
      var q = im.getBoundingClientRect(), a = q.width * q.height;
      if (a < 1600 || e.clientX < q.left || e.clientX > q.right || e.clientY < q.top || e.clientY > q.bottom) continue;
      var cs = getComputedStyle(im); if (cs.visibility === "hidden" || cs.display === "none") continue;
      if (a < ba) { best = im; ba = a; }
    }
    return best;
  }
  function target(e) {
    var n = e.target; if (!(n instanceof Element) || host.contains(n) || n === host) return null;
    var media = pickMedia(e, n); if (media) return media;
    var t = n.closest(PICK);
    // Sites built from generic <div>/<span> (most app builders): a coarse container must not swallow a clearly clicked leaf.
    if (!t || (CONTAINER.test(t.tagName) && t !== n)) {
      var leaf = null;
      for (var c = n; c && c !== t && c !== document.body && c !== document.documentElement; c = c.parentElement) {
        if (/^(img|picture|svg|video|canvas|input|textarea|select)$/i.test(c.tagName) || ownText(c)) { leaf = c; break; }
      }
      if (leaf) return leaf;
    }
    return t;
  }
  function startPick(t) { sel = { id: null, number: "•", type: "replace", locator: locatorOf(t), comment: "", replacementText: "", attachments: [], revision: 0 }; saveState = ""; render(); }
  var CONTAINER = /^(section|header|footer|nav|li|figure|blockquote|td|th)$/i;
  function ownText(c) { for (var k = c.firstChild; k; k = k.nextSibling) if (k.nodeType === 3 && k.nodeValue.trim()) return true; return false; }
  document.addEventListener("mouseover", function (e) { if (!on || sel || !open()) return; var t = target(e); if (t !== hover) { hover = t; drawPins(); } }, true);
  document.addEventListener("click", function (e) {
    if (!on) return;
    var n = e.target; if (n === host || (n instanceof Element && host.contains(n))) return;
    e.preventDefault(); e.stopPropagation(); // review mode: the site's own links and buttons must not fire
    if (submitting) return;
    if (sel) { // another element clicked while a note is open: save/close that note and open the new one
      var t2 = open() ? target(e) : null; if (!t2 || locate(sel.locator) === t2) return;
      return void flushNow(sel).then(function () { flash = ""; startPick(t2); });
    }
    if (!open()) { flash = L.locked; return render(); }
    var t = target(e); if (!t) { flash = L.pickNone; return render(); }
    flash = ""; startPick(t);
  }, true);
  ["submit", "auxclick", "dblclick"].forEach(function (n) { document.addEventListener(n, function (e) { if (on && !host.contains(e.target)) { e.preventDefault(); e.stopPropagation(); } }, true); });
  var raf = 0; function soon() { if (!raf) raf = requestAnimationFrame(function () { raf = 0; if (on) drawPins(); }); }
  window.addEventListener("scroll", soon, { passive: true }); phone.addEventListener("change", function () { render(); }); // only when crossing the phone breakpoint: the on-screen keyboard also fires resize and must not rebuild the editor
  window.addEventListener("resize", soon);
  setInterval(function () { if (on) drawPins(); }, 1500); // layout can change without a scroll or resize (images, fonts, menus)

  /* ---------- rounds ---------- */
  function submit() {
    if (waiting.length || uploads || sending) { flash = L.imgWait; return render(); }
    if (!items.length) { flash = L.empty; return render(); }
    confirming = true; confirmFocus = true; render();
  }
  function doSubmit() {
    if (submitting) return;
    confirming = false;
    if (waiting.length || uploads || sending) { flash = L.imgWait; return render(); }
    if (!items.length) { flash = L.empty; return render(); }
    submitting = true; render();
    var deleting = removals; removals = [];
    Promise.all(deleting.concat(items.map(function (it) { return flushNow(it); }))).then(function (saved) {
      if (saved.indexOf(false) >= 0) { var u = new Error("UNSENT"); u.code = "UNSENT"; throw u; } // never submit a round that is missing the client's latest text
      if (waiting.length || uploads || sending) { var w = new Error("IMAGES"); w.code = "IMAGES"; throw w; }
      return call("POST", BASE + "/rounds/" + roundNo + "/submit"); })
      .then(function () { flash = L.sent; sel = null; return reload(); }).then(function () { submitting = false; render(); }).catch(function (e) { submitting = false; flash = e.code === "EMPTY_ROUND" ? L.empty : e.code === "UNSENT" ? L.unsent : e.code === "IMAGES" ? L.imgWait : L.err; render(); });
  }
  function reload() {
    return call("GET", BASE).then(function (fb) {
      maxRounds = fb.maxRounds; var last = fb.rounds[fb.rounds.length - 1];
      if (!last) { round = null; roundNo = 0; items = []; return; }
      roundNo = last.number; round = last;
      return call("GET", BASE + "/rounds/" + roundNo + "/items").then(function (l) { round = l.round; items = l.items; items.forEach(function (x) { x.saved = canon(body(x)); }); return recover(); });
    });
  }

  new MutationObserver(function () { var was = he; syncLang(); if (was !== he) render(); }).observe(document.documentElement, { attributes: true, attributeFilter: ["lang"] });
  document.body.appendChild(host);
  TAB = uuid();
  if (navigator.locks) navigator.locks.request("plfb-tab:" + TAB, function () { return new Promise(function () {}); });
  // Single-page sites (React hydration, route changes) can rebuild <body> and drop our host: put it back, so the panel survives the site's own rendering.
  new MutationObserver(function () { if (!host.isConnected && document.body) document.body.appendChild(host); }).observe(document.documentElement, { childList: true, subtree: false });
  new MutationObserver(function () { if (!host.isConnected && document.body) document.body.appendChild(host); }).observe(document.body, { childList: true });
  // Starting a review from the Portal means: select now. Feedback mode opens by itself when a round is open (the button stays as the way to leave it).
  reload().then(function () { if (open()) on = true; render(); }).catch(function () { render(); });
})();
