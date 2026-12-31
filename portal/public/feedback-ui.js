// Visual-review section of the Portal: the client's status / start review / final approval, and the staff dashboard.
// All server text is written with textContent (via h()), never as HTML. Strings are he/en like the rest of the Portal.
const D = {
  he: {
    title: "משוב ואישור האתר", dash: "לוח משוב (צוות PageLoom)", none: "עדיין לא נפתח סבב משוב לאתר הזה.", round: "סבב", of: "מתוך",
    st: { open: "פתוח לכם", submitted: "נשלח לצוות, ממתין לטיפול", in_progress: "בטיפול הצוות", completed: "הושלם" },
    attn: { needs_pageloom: "ממתין לצוות", client_working: "הלקוח עובד על הסבב", awaiting_next_round: "ממתין לפתיחת סבב הבא", awaiting_approval: "ממתין לאישור סופי", approved: "מאושר", none: "—" },
    start: "פתיחת מצב משוב באתר", startHelp: "האתר ייפתח עם כלי המשוב. הקישור תקף שעה אחת ורק מהאתר הרשום. בפעם הראשונה, אחרי ההתחברות לאתר, חזרו לכאן ולחצו שוב על הכפתור כדי שכלי המשוב ייפתח.", noOrigin: "כתובת האתר עדיין לא רשומה לבדיקה. פנו ל-PageLoom.",
    approveH: "מוכנים לאשר?", approveLead: "זה הצעד האחרון. כך נראה הנוסח שתאשרו:", thanks: "תודה! האישור נשמר.", howH: "איך זה עובד", how: "יש לכם עד שני סבבי תיקונים מלאים. בכל סבב מסמנים באתר כל מה שרוצים לשנות, שולחים לצוות, ואנחנו מטפלים בכל הבקשות. הבדיקה לא משנה את האתר עצמו.", terms: ["בקשה שחורגת ממה שהוסכם תסומן \"מחוץ להיקף\" עם הסבר.", "טעות שלנו (משהו שאינו כמו שהוסכם או שבור) מתוקנת על ידינו ואינה נספרת כסבב.", "אישור האתר ואישור הפרסום הם שני שלבים נפרדים. אנחנו לא מפרסמים לפני שניתנה הרשאה."], recorded: "נשמרים: שם המאשר, כתובת הדוא\"ל, המועד, גרסת האתר וגרסת הנוסח.", pubH: "אישור פרסום", pubLead: "האתר אושר. כדי שנחבר את הדומיין ונפרסם, נדרשת הרשאה נפרדת:", pubGo: "אישור פרסום", pubDone: "הרשאת הפרסום נשמרה ב", pubWait: "ממתינים להרשאת הפרסום מהמאשר.", reqH: "הבקשות שלכם", rs: { new: "התקבלה", in_progress: "בטיפול", done: "בוצע", out_of_scope: "מחוץ להיקף", needs_clarification: "ממתינה להבהרה" }, ty: { replace: "החלפה", add: "הוספה", remove: "הסרה", correct: "תיקון" }, teamNote: "הערת הצוות:", confirm: "קראתי ואני מאשר/ת", approve: "אישור האתר", approved: "האתר אושר ב", export: "הורדת תיעוד (JSON)", exporting: "מכין…",
    waitNext: "הסבב הושלם. ניתן לאשר את האתר, או להמתין לפתיחת סבב נוסף על ידי הצוות.", wait: "הסבב אצל הצוות. תקבלו עדכון כשהושלם.",
    started: "המשוב התחיל", sentAt: "המשוב נשלח", noData: "אין אתרים עם סבב משוב כרגע.", site: "אתר", status: "סטטוס", progress: "טופלו", open: "פתיחת סבב", version: "גרסת האתר (למשל מזהה פרסום)", complete: "סגירת הסבב",
    copyFix: "העתק הוראות תיקון", copiedFix: "הוראות התיקון הועתקו", noOpenFix: "אין בקשות פתוחות בסבב הזה", roundPick: "סבב", dlFile: "הורדת קובץ",
    location: "מיקום", comment: "הערה", repl: "טקסט חדש", att: "תמונות", type: { replace: "החלפה", add: "הוספה", remove: "הסרה", correct: "תיקון" },
    istat: { new: "חדש", in_progress: "בטיפול", done: "בוצע", out_of_scope: "מחוץ להיקף" }, note: "הערת צוות", save: "שמירה", saved: "נשמר", back: "חזרה לרשימה", refresh: "רענון",
    noApprover: "עדיין לא הוגדר מאשר לאתר. פנו ל-PageLoom כדי שנגדיר מי מוסמך לאשר אותו.", notApprover: "רק המאשר שהוגדר לאתר יכול לאשר אותו. לפרטים פנו ל-PageLoom.",
    apprH: "מי רשאי לאשר את האתר", apprHelp: "עד שני משתמשי לקוח. כל עוד לא הוגדר מאשר, אף אחד לא יכול לאשר את האתר.", apprSave: "שמירת מאשרים", apprOwnerOnly: "רק הבעלים יכול לשנות את הרשימה.", apprNone: "אין משתמשי לקוח פעילים לאתר הזה.",
    err: "הפעולה נכשלה", unresolved: "יש בקשות שלא הוכרעו. סמנו אותן כבוצע או מחוץ להיקף.", needNote: "בקשה מחוץ להיקף דורשת הערת צוות עם הסבר.", page: "עמוד", items: "בקשות"
  },
  en: {
    title: "Website review and approval", dash: "Feedback dashboard (PageLoom team)", none: "No feedback round has been opened for this site yet.", round: "Round", of: "of",
    st: { open: "Open for you", submitted: "Sent to the team, waiting", in_progress: "Being handled by the team", completed: "Completed" },
    attn: { needs_pageloom: "Waiting for the team", client_working: "Client is working on the round", awaiting_next_round: "Waiting for the next round to open", awaiting_approval: "Waiting for final approval", approved: "Approved", none: "—" },
    start: "Open feedback mode on the site", startHelp: "The site opens with the review tools. The link is valid for one hour and only from the registered site. The first time, after you sign in to the site, come back here and press this button again so the review tools open.", noOrigin: "The site address is not registered for review yet. Contact PageLoom.",
    approveH: "Ready to approve?", approveLead: "This is the final step. Here is the exact wording you are approving:", thanks: "Thank you! Your approval was saved.", howH: "How it works", how: "You have up to two full revision rounds. In each round you mark on the site everything you want changed, send it to the team, and we handle every request. Reviewing never changes the site itself.", terms: ["A request beyond what was agreed is marked \"out of scope\" with an explanation.", "A mistake of ours (something not as agreed, or broken) is fixed by us and does not count as a round.", "Approving the website and authorizing publication are two separate steps. We do not publish before it is given."], recorded: "Recorded: the approver's name, email address, the time, the website version and the wording version.", pubH: "Authorize publishing", pubLead: "The website is approved. For us to connect the domain and publish, a separate authorization is needed:", pubGo: "Authorize publishing", pubDone: "Publishing was authorized on", pubWait: "Waiting for the approver to authorize publishing.", reqH: "Your requests", rs: { new: "Received", in_progress: "Being handled", done: "Done", out_of_scope: "Out of scope", needs_clarification: "Waiting for clarification" }, ty: { replace: "Replace", add: "Add", remove: "Remove", correct: "Correct" }, teamNote: "Team note:", confirm: "I have read this and confirm", approve: "Approve the website", approved: "The website was approved on", export: "Download the record (JSON)", exporting: "Preparing…",
    waitNext: "The round is completed. You can approve the website, or wait for the team to open another round.", wait: "The round is with the team. You will be told when it is completed.",
    started: "Feedback started", sentAt: "Feedback submitted", noData: "No sites have a feedback round right now.", site: "Site", status: "Status", progress: "Handled", open: "Open round", version: "Site version (e.g. publish id)", complete: "Complete round",
    copyFix: "Copy fix instructions", copiedFix: "Fix instructions copied", noOpenFix: "No open requests in this round", roundPick: "Round", dlFile: "Download file",
    location: "Location", comment: "Comment", repl: "New text", att: "Images", type: { replace: "Replace", add: "Add", remove: "Remove", correct: "Correct" },
    istat: { new: "New", in_progress: "In progress", done: "Done", out_of_scope: "Out of scope" }, note: "Team note", save: "Save", saved: "Saved", back: "Back to list", refresh: "Refresh",
    noApprover: "No approver has been designated for this site yet. Contact PageLoom so we can set who may approve it.", notApprover: "Only the approver designated for this site can approve it. Contact PageLoom for details.",
    apprH: "Who may approve the website", apprHelp: "Up to two client users. Until an approver is designated, nobody can approve the website.", apprSave: "Save approvers", apprOwnerOnly: "Only the owner can change this list.", apprNone: "There are no active client users for this site.",
    err: "The action failed", unresolved: "Some requests are unresolved. Mark them done or out of scope.", needNote: "An out-of-scope request needs a team note explaining why.", page: "Page", items: "requests"
  }
};
// Must match APPROVAL_STATEMENTS["2"] and PUBLISH_STATEMENT in src/feedback.ts (the server records the exact text itself).
const STATEMENT = {
  he: "אני מאשר/ת שעברתי על האתר ושהוא מאושר בגרסתו הנוכחית, ושהבקשות שלי בסבבי התיקונים טופלו או הוכרעו. לאחר האישור לא ייפתחו סבבי תיקונים נוספים. אישור זה אינו מאשר פרסום; ההרשאה לפרסם ניתנת בנפרד. PageLoom ממשיכה לתקן טעויות שלה.",
  en: "I confirm that I have reviewed the website and approve it in its current version, and that my requests in the revision rounds were handled or settled. No further revision rounds will be opened after approval. This approval does not authorize publishing; that is given separately. PageLoom remains responsible for fixing its own mistakes."
};
const PUBLISH_STATEMENT = {
  he: "אני מאשר/ת ל-PageLoom לחבר את הדומיין ולפרסם את האתר בגרסה שאושרה.",
  en: "I authorize PageLoom to connect the domain and publish the website in the version that was approved."
};

function download(name, text) {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const a = document.createElement("a"); a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}
import { attachmentFileName, buildFixInstructions, isOpenRequest } from "/fix-instructions.js";
const fmt = (iso, lang) => iso ? new Date(iso).toLocaleString(lang === "he" ? "he-IL" : "en-GB") : "";

/** ctx: { h, api, banner, say, lang, role, tenantId, siteId } -> a <section> that fills itself in. */
export function feedbackSection(ctx) {
  const { h, api, banner, say, lang, role } = ctx, T = D[lang];
  const staff = role === "owner" || role === "admin";
  const card = h("section", { class: "card", "aria-labelledby": "fbH" }, h("h2", { id: "fbH" }, staff ? T.dash : T.title));
  const body = h("div", {}); card.append(body);
  const base = (t, s) => `/api/tenants/${encodeURIComponent(t)}/sites/${encodeURIComponent(s)}/feedback`;
  const fail = e => { if (e && e.message === "UNAUTH") return; body.prepend(banner("error", e && e.code === "UNRESOLVED_ITEMS" ? T.unresolved : T.err)); };

  async function exportBtn(t, s) {
    const b = h("button", { type: "button", class: "ghost" }, T.export);
    b.addEventListener("click", async () => { b.disabled = true; b.textContent = T.exporting; try { download(`feedback-${t}-${s}.json`, JSON.stringify(await api("GET", `${base(t, s)}/export`), null, 2)); } catch (e) { fail(e); } finally { b.disabled = false; b.textContent = T.export; } });
    return b;
  }

  /* ---------- client ---------- */
  /** The client sees what happened to every request of each sent round: done, out of scope (with the team note), or still being handled. Text only. */
  async function requestLists(t, s, fb) {
    for (const r of fb.rounds) {
      if (r.status === "open") continue;
      const { items } = await api("GET", `${base(t, s)}/rounds/${r.number}/items`);
      if (!items.length) continue;
      const ul = h("ul", { class: "fb-reqs" });
      for (const it of items) {
        const snip = String(it.comment || it.replacementText || (it.locator && it.locator.textSnapshot) || "").slice(0, 90), st = it.adminStatus || "new";
        ul.append(h("li", {}, h("span", { class: "fb-n" }, `#${it.number}`), " ", h("span", {}, `${T.ty[it.type] || it.type}${snip ? ": " + snip : ""}`), " ", h("span", { class: "fb-chip " + st }, T.rs[st] || st),
          it.adminNote ? h("div", { class: "help" }, `${T.teamNote} ${it.adminNote}`) : ""));
      }
      body.append(h("h3", {}, `${T.reqH} - ${T.round} ${r.number}`), ul);
    }
  }
  async function renderClient() {
    body.replaceChildren();
    const t = ctx.tenantId, s = ctx.siteId, fb = await api("GET", base(t, s));
    if (!fb.rounds.length) return body.append(h("p", {}, T.none));
    const last = fb.rounds[fb.rounds.length - 1];
    if (!fb.approval) body.append(h("div", { class: "fb-how" }, h("strong", {}, T.howH), h("p", { class: "help" }, T.how), h("ul", { class: "help fb-terms" }, T.terms.map(x => h("li", {}, x)))));
    body.append(h("p", {}, h("strong", {}, `${T.round} ${last.number} ${T.of} ${fb.maxRounds}: `), T.st[last.status] || last.status),
      h("div", { class: "fb-steps", "aria-hidden": "true" }, Array.from({ length: fb.maxRounds }, (_, i) => h("span", { class: "fb-dot" + (i + 1 <= last.number ? " on" : "") }))));
    await requestLists(t, s, fb);
    if (fb.approval) {
      body.append(banner("ok", `${T.thanks} ${T.approved} ${fmt(fb.approval.approvedAt, lang)}`));
      if (fb.publishAuthorization) body.append(banner("ok", `${T.pubDone} ${fmt(fb.publishAuthorization.authorizedAt, lang)}`));
      else if (fb.canApprove) {
        const pc = h("input", { type: "checkbox", id: "fbPubConfirm", "aria-describedby": "fbPubStmt" }), pb = h("button", { type: "button", disabled: true, class: "fb-go" }, T.pubGo);
        pc.addEventListener("change", () => { pb.disabled = !pc.checked; });
        pb.addEventListener("click", async () => { pb.disabled = true; try { await api("POST", `${base(t, s)}/publish-authorization`, { confirm: true, statementVersion: "1" }); await renderClient(); } catch (e) { pb.disabled = false; fail(e); } });
        body.append(h("section", { class: "fb-approve", "aria-labelledby": "fbPubH" }, h("h3", { id: "fbPubH" }, T.pubH), h("p", { class: "help" }, T.pubLead), h("blockquote", { class: "fb-statement", id: "fbPubStmt", dir: lang === "he" ? "rtl" : "ltr" }, PUBLISH_STATEMENT[lang]), h("label", { class: "fb-check" }, pc, h("span", {}, T.confirm)), pb));
      } else body.append(h("p", { class: "help" }, T.pubWait));
      body.append(await exportBtn(t, s)); return;
    }
    if (last.status === "open") {
      const origin = fb.reviewOrigins[0];
      if (!origin) body.append(banner("error", T.noOrigin));
      else {
        const b = h("button", { type: "button" }, T.start);
        b.addEventListener("click", async () => {
          b.disabled = true;
          // the tab is opened inside the click itself: a phone browser blocks a tab opened after waiting for the server
          const w = window.open("about:blank", "_blank");
          if (w) w.opener = null;
          try { const r = await api("POST", `${base(t, s)}/review-session`, { origin }), url = `${origin}/#pl-review=${r.code}`; if (w) w.location.replace(url); else window.location.assign(url); } // blocked anyway: go there in this tab
          catch (e) { w?.close(); fail(e); } finally { b.disabled = false; }
        });
        body.append(b, h("p", { class: "help" }, T.startHelp));
      }
    } else if (last.status === "completed") {
      body.append(h("p", {}, T.waitNext));
      if (!fb.canApprove) body.append(h("p", { class: "help" }, fb.approversSet ? T.notApprover : T.noApprover));
      else {
      const chk = h("input", { type: "checkbox", id: "fbConfirm", "aria-describedby": "fbStmt" }), btn = h("button", { type: "button", disabled: true, class: "fb-go" }, T.approve);
      chk.addEventListener("change", () => { btn.disabled = !chk.checked; });
      btn.addEventListener("click", async () => { btn.disabled = true; try { await api("POST", `${base(t, s)}/approval`, { confirm: true, statementVersion: "2" }); await renderClient(); } catch (e) { btn.disabled = false; fail(e); } });
      body.append(h("section", { class: "fb-approve", "aria-labelledby": "fbApproveH" }, h("h3", { id: "fbApproveH" }, T.approveH), h("p", { class: "help" }, T.approveLead), h("blockquote", { class: "fb-statement", id: "fbStmt", dir: lang === "he" ? "rtl" : "ltr" }, STATEMENT[lang]), h("label", { class: "fb-check" }, chk, h("span", {}, T.confirm)), btn, h("p", { class: "help" }, T.recorded)));
      }
    } else body.append(h("p", { class: "help" }, T.wait));
    if (fb.rounds.some(r => r.status !== "open")) body.append(await exportBtn(t, s));
  }

  /* ---------- staff ---------- */
  // A site that never had a round is not in the overview, so its first round is opened from here (the site open in the editor).
  function firstRound(rows) {
    const { tenantId: t, siteId: s } = ctx;
    if (!t || !s || rows.some(r => r.tenantId === t && r.siteId === s)) return "";
    const v = h("input", { type: "text", maxlength: "200", "aria-label": T.version, placeholder: T.version }), ob = h("button", { type: "button" }, `${T.open}: ${ctx.tenantName || t} / ${s}`);
    ob.addEventListener("click", async () => { ob.disabled = true; try { await api("POST", `${base(t, s)}/rounds`, { siteVersion: v.value.trim() }); await load(); } catch (e) { ob.disabled = false; fail(e); } });
    return h("div", { class: "field" }, v, " ", ob);
  }
  async function renderList() {
    body.replaceChildren();
    const rows = await api("GET", "/api/feedback/overview");
    const refresh = h("button", { type: "button", class: "ghost" }, T.refresh); refresh.addEventListener("click", () => load());
    if (!rows.length) { body.append(h("p", {}, T.noData), firstRound(rows), refresh); return; }
    const ul = h("ul", { class: "versions" });
    for (const r of rows) {
      const open = h("button", { type: "button", class: "ghost" }, `${r.tenantName} / ${r.siteId}`);
      open.addEventListener("click", () => renderDetail(r));
      ul.append(h("li", {}, open, " ", h("strong", {}, T.attn[r.attention] || r.attention), " ", h("span", { class: "help" },
        `${T.round} ${r.roundsOpened}/${r.maxRounds}` + (r.latest ? ` · ${r.latest.resolved}/${r.latest.items} ${T.progress}` + (r.latest.submittedAt ? ` · ${fmt(r.latest.submittedAt, lang)}` : "") : ""))));
    }
    body.append(ul, firstRound(rows), refresh);
  }

  async function renderDetail(row, pick) {
    body.replaceChildren();
    const r = (await api("GET", "/api/feedback/overview")).find(x => x.tenantId === row.tenantId && x.siteId === row.siteId) || row; // fresh status, not the list's stale one
    const t = r.tenantId, s = r.siteId, back = h("button", { type: "button", class: "ghost" }, T.back); back.addEventListener("click", () => load());
    const fb = await api("GET", base(t, s)), latest = fb.rounds[fb.rounds.length - 1], last = (pick && fb.rounds.find(x => x.number === pick)) || latest;
    body.append(back, h("h3", {}, `${r.tenantName} / ${s}`), h("p", {}, h("strong", {}, T.attn[r.attention] || r.attention), last ? ` · ${T.round} ${last.number}/${fb.maxRounds} · ${T.st[last.status] || last.status}` : ""));
    // staff only: when the client started and sent the latest round
    if (last && (last.startedAt || last.submittedAt)) body.append(h("p", { class: "help" }, [last.startedAt ? `${T.started}: ${fmt(last.startedAt, lang)}` : "", last.submittedAt ? `${T.sentAt}: ${fmt(last.submittedAt, lang)}` : ""].filter(Boolean).join(" \u00b7 ")));
    const msg = h("div", {}); body.append(msg);
    const flash = (k, kind) => { msg.replaceChildren(banner(kind, k)); };
    // who may approve: the owner edits the list, other staff see it
    try {
      const ap = await api("GET", `${base(t, s)}/approvers`), box = h("div", { class: "field" }, h("strong", {}, T.apprH), h("p", { class: "help" }, T.apprHelp));
      const boxes = ap.candidates.map(c => [h("input", { type: "checkbox", checked: c.approver, disabled: role !== "owner" }), c]);
      if (!boxes.length) box.append(h("p", { class: "help" }, T.apprNone));
      for (const [cb, c] of boxes) box.append(h("label", { style: "display:block" }, cb, " ", c.name ? `${c.name} · ${c.email || ""}` : (c.email || c.uid)));
      if (role === "owner" && boxes.length) {
        const sv = h("button", { type: "button", class: "ghost" }, T.apprSave);
        sv.addEventListener("click", async () => {
          const uids = boxes.filter(([cb]) => cb.checked).map(([, c]) => c.uid);
          if (uids.length > ap.max) return flash(T.err, "error");
          try { await api("PUT", `${base(t, s)}/approvers`, { uids }); flash(T.saved, "ok"); } catch (e) { flash(T.err, "error"); }
        });
        box.append(sv);
      } else if (boxes.length) box.append(h("p", { class: "help" }, T.apprOwnerOnly));
      body.append(box);
    } catch (e) { /* the list is optional for the rest of the page */ }
    // open the next round
    const nextAllowed = !fb.approval && fb.roundsOpened < fb.maxRounds && (!latest || latest.status === "completed");
    if (nextAllowed) {
      const v = h("input", { type: "text", maxlength: "200", "aria-label": T.version, placeholder: T.version }), ob = h("button", { type: "button" }, T.open);
      ob.addEventListener("click", async () => { try { await api("POST", `${base(t, s)}/rounds`, { siteVersion: v.value.trim() }); renderDetail(r); } catch (e) { flash(T.err, "error"); } });
      body.append(h("div", { class: "field" }, v, " ", ob));
    }
    if (last) {
      const data = await api("GET", `${base(t, s)}/rounds/${last.number}/items`), canWork = last.status === "submitted" || last.status === "in_progress";
      const list = h("ol", { class: "versions enqs" });
      for (const it of data.items) {
        const loc = it.locator, where = [`${T.page} ${loc.page}`, loc.elementId || loc.tag, loc.textSnapshot && `"${loc.textSnapshot.slice(0, 80)}"`].filter(Boolean).join(" · ");
        const thumbs = h("div", {});
        for (const a of it.attachments || []) {
          const img = h("img", { alt: "", width: "72", height: "72", style: "object-fit:cover;border-radius:6px;margin-inline-end:6px" }); thumbs.append(img);
          const dl = h("button", { type: "button", class: "ghost", "aria-label": `${T.dlFile} ${thumbs.querySelectorAll("img").length}` }, `${T.dlFile} ${thumbs.querySelectorAll("img").length}`), idx = thumbs.querySelectorAll("img").length - 1; thumbs.append(dl);
          api("GET", `${base(t, s)}/attachments/${a}/file`).then(blob => { img.src = URL.createObjectURL(blob); dl.addEventListener("click", () => { const u = URL.createObjectURL(blob), l = document.createElement("a"); l.href = u; l.download = attachmentFileName(it.number, idx, blob.type); l.click(); setTimeout(() => URL.revokeObjectURL(u), 1000); }); }).catch(() => { dl.disabled = true; });
        }
        const sel = h("select", { "aria-label": T.status }, ["new", "in_progress", "done", "out_of_scope"].map(k => h("option", { value: k, selected: it.adminStatus === k }, T.istat[k])));
        const note = h("input", { type: "text", maxlength: "500", "aria-label": T.note, placeholder: T.note, value: it.adminNote || "" });
        const sv = h("button", { type: "button", class: "ghost" }, T.save);
        sel.disabled = note.disabled = sv.disabled = !canWork;
        sv.addEventListener("click", async () => {
          if (sel.value === "out_of_scope" && !note.value.trim()) return flash(T.needNote, "error");
        try { await api("PUT", `${base(t, s)}/rounds/${last.number}/items/${it.id}/status`, { status: sel.value, ...(note.value.trim() ? { note: note.value.trim() } : {}) }); flash(T.saved, "ok"); say(T.saved); }
          catch (e) { flash(e && e.code === "VALIDATION" ? T.err : T.err, "error"); }
        });
        list.append(h("li", { class: "enq" },
          h("div", { class: "enq-head" }, h("strong", {}, `#${it.number} ${T.type[it.type] || it.type}`), h("span", { class: "help" }, where)),
          it.comment && h("p", { class: "enq-msg" }, `${T.comment}: ${it.comment}`), it.replacementText && h("p", { class: "enq-msg" }, `${T.repl}: ${it.replacementText}`), thumbs,
          h("div", { class: "field" }, sel, " ", note, " ", sv)));
      }
      const copy = h("button", { type: "button", class: "ghost" }, T.copyFix);
      copy.addEventListener("click", async () => {
        if (!data.items.some(isOpenRequest)) return flash(T.noOpenFix, "info");
        const text = buildFixInstructions({ tenantName: r.tenantName, siteId: s, round: last, items: data.items, lang });
        try { await navigator.clipboard.writeText(text); } catch { const ta = h("textarea", { style: "position:fixed;opacity:0" }, text); document.body.append(ta); ta.select(); document.execCommand("copy"); ta.remove(); } // never changes any status
        flash(T.copiedFix, "ok"); say(T.copiedFix);
      });
      const pickRound = fb.rounds.length > 1 ? h("select", { "aria-label": T.roundPick, onchange: e => renderDetail(r, Number(e.target.value)) }, fb.rounds.map(x => h("option", { value: x.number, selected: x.number === last.number }, `${T.roundPick} ${x.number}`))) : null;
      body.append(h("h4", {}, `${data.items.length} ${T.items}`), h("div", { class: "field" }, pickRound, pickRound ? " " : "", copy), list);
      if (canWork) {
        const cb = h("button", { type: "button" }, T.complete);
        cb.addEventListener("click", async () => { try { await api("POST", `${base(t, s)}/rounds/${last.number}/complete`); renderDetail(r); } catch (e) { flash(e && e.code === "UNRESOLVED_ITEMS" ? T.unresolved : T.err, "error"); } });
        body.append(cb);
      }
    }
    if (last) body.append(" ", await exportBtn(t, s));
  }

  async function load() { try { await (staff ? renderList() : renderClient()); } catch (e) { fail(e); } }
  load();
  return card;
}
