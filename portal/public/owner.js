import { errText, t } from "/i18n.js";
import { clientState, inviteLink } from "/owner-state.js";

/**
 * Owner home: the list of clients (tenants) and their sites, with status, plus "new client". Everything shown comes from /api/me (owner = all
 * tenants, decided on the server) and every action is an existing, server-authorized endpoint; nothing here grants anything. All text is set with
 * textContent/properties via `h` (no HTML strings). Invitation links are shown once and never persisted anywhere by the page.
 */
export function renderOwnerHome({ me, api, h, banner, main, say, onOpen, refresh, notice, board = [], help, closeHelp }) {
  const box = (title, ...kids) => h("section", { class: "card" }, h("h2", {}, title), ...kids);
  const chip = (text, kind) => h("span", { class: `chip ${kind}` }, text);

  /** One-time invitation link with a copy button. */
  const linkBox = (token, expiresAt) => {
    const link = inviteLink(location.origin, token), status = h("span", { class: "status", role: "status" });
    return h("div", { class: "invite-out" }, banner("ok", t("ownInviteShown")),
      h("p", { class: "mono", id: "inviteOut" }, link),
      h("div", { class: "row" }, h("button", { type: "button", class: "ghost", onclick: async () => { try { await navigator.clipboard.writeText(link); status.textContent = t("ownCopied"); } catch { status.textContent = t("ownCopyManual"); } } }, t("ownCopy")), status),
      h("p", { class: "help" }, `${t("ownExpires")}: ${new Date(expiresAt).toLocaleDateString(document.documentElement.lang === "he" ? "he-IL" : "en-GB")}`));
  };

  const clientCard = tn => {
    const s = clientState(tn), out = h("div"), inviteForm = h("form", { hidden: true, class: "inline-form", onsubmit: async e => {
      e.preventDefault(); out.replaceChildren();
      try { const r = await api("POST", `/api/tenants/${encodeURIComponent(tn.id)}/invitations`, { email: mail.value.trim() }); out.replaceChildren(linkBox(r.token, r.expiresAt)); mail.value = ""; inviteForm.hidden = true; }
      catch (ex) { if (ex.message !== "UNAUTH") out.replaceChildren(banner("error", errText(ex.code))); }
    } }), mail = h("input", { type: "email", required: true, "aria-label": t("ownEmailInv"), autocomplete: "off", dir: "ltr" });
    inviteForm.append(h("label", {}, t("ownEmailInv")), mail, h("button", { type: "submit" }, t("ownMakeInvite")));
    const freeze = h("button", { type: "button", class: "ghost", onclick: async ev => {
      ev.target.disabled = true;
      try { await api("POST", `/api/tenants/${encodeURIComponent(tn.id)}/freeze`, { disabled: !s.frozen }); await refresh(); }
      catch (ex) { if (ex.message !== "UNAUTH") out.replaceChildren(banner("error", errText(ex.code))); ev.target.disabled = false; }
    } }, s.frozen ? t("ownUnfreeze") : t("ownFreeze"));
    const rows = board.filter(b => b.tenantId === tn.id);
    const kind = b => (b.attention === "approved" ? "ok" : b.attention === "needs_pageloom" ? "bad" : "warn");
    const where = b => (rows.length > 1 ? b.siteId + " \u00b7 " : "") + t("boardRound") + " " + b.roundsOpened + "/" + b.maxRounds + (b.latest ? " \u00b7 " + b.latest.resolved + "/" + b.latest.items : "");
    const feedbackLine = rows.length
      ? rows.map(b => h("div", { class: "help board" }, h("span", { class: "chip " + kind(b) }, t("attn_" + b.attention)), " " + where(b)))
      : [h("div", { class: "help board" }, t("boardNone"))];
    return h("li", { class: "client" },
      h("div", { class: "client-head" }, h("strong", {}, tn.name), chip(s.active ? t("stActive") : t("stProvisioning"), s.active ? "ok" : "warn"), chip(s.frozen ? t("editFrozen") : t("editOpen"), s.frozen ? "warn" : "ok")),
      ...feedbackLine,
      h("div", { class: "help" }, `${t("ownSites")}: ${s.sites} · ${s.published ? t("pubYes") : t("pubNo")}`),
      h("div", { class: "row" },
        ...tn.sites.map(site => h("button", { type: "button", onclick: () => onOpen({ tenantId: tn.id, tenantName: tn.name, siteId: site }) }, tn.sites.length > 1 ? `${t("ownOpen")} — ${site}` : t("ownOpen"))),
        freeze, h("button", { type: "button", class: "ghost", disabled: !s.active, onclick: () => { inviteForm.hidden = !inviteForm.hidden; if (!inviteForm.hidden) mail.focus(); } }, t("ownNewInvite"))),
      inviteForm, invites(tn), out);
  };

  /** What actually happened to each link. "Sent" is only what the owner records: the portal sends nothing itself. */
  const invites = tn => {
    const list = h("div", { class: "help" }), when = v => (v ? new Date(v).toLocaleString(document.documentElement.lang === "he" ? "he-IL" : "en-GB") : "\u2014");
    const load = async () => {
      try {
        const rows = await api("GET", `/api/tenants/${encodeURIComponent(tn.id)}/invitations`);
        list.replaceChildren(...(rows.length ? rows.map(row) : [h("p", {}, t("invNone"))]));
      } catch (ex) { if (ex.message !== "UNAUTH") list.replaceChildren(banner("error", errText(ex.code))); }
    };
    const row = i => {
      const channel = h("select", { "aria-label": t("invChannel") }, ["whatsapp", "email", "sms", "in_person", "other"].map(c => h("option", { value: c }, t("ch_" + c))));
      const mark = h("button", { type: "button", class: "ghost", onclick: async () => { mark.disabled = true; try { await api("POST", `/api/tenants/${encodeURIComponent(tn.id)}/invitations/${i.id}/sent`, { channel: channel.value }); await load(); } catch (ex) { mark.disabled = false; if (ex.message !== "UNAUTH") list.append(banner("error", errText(ex.code))); } } }, t("invMarkSent"));
      return h("div", { class: "invite-row" }, h("div", { dir: "ltr" }, i.email),
        h("div", {}, `${t("invCreated")}: ${when(i.createdAt)} \u00b7 ${t("invSent")}: ${i.sentAt ? when(i.sentAt) + " (" + t("ch_" + i.sentChannel) + ")" : t("invNotSent")} \u00b7 ${t("invOpened")}: ${when(i.openedAt)} \u00b7 ${t("invRegistered")}: ${when(i.acceptedAt)}`),
        !i.sentAt && i.status === "pending" ? h("div", { class: "row" }, channel, mark) : null);
    };
    return h("details", { ontoggle: e => { if (e.target.open) load(); } }, h("summary", {}, t("invTitle")), list);
  };

  // New client
  const created = h("div"), name = h("input", { id: "ncName", type: "text", required: true, minLength: 2, maxLength: 100, autocomplete: "off" }), email = h("input", { id: "ncEmail", type: "email", required: true, autocomplete: "off", dir: "ltr" });
  const tpl = h("select", { id: "ncTpl" }, h("option", { value: "landing-basic" }, t("tplLanding")), h("option", { value: "dear-ra-mona" }, t("tplDear")));
  const siteUrl = h("input", { id: "ncUrl", type: "url", autocomplete: "off", dir: "ltr", placeholder: "https://" });
  const submit = h("button", { type: "submit" }, t("ownCreate"));
  const form = h("form", { class: "card", "aria-labelledby": "ncH", onsubmit: async e => {
    e.preventDefault(); created.replaceChildren(); submit.disabled = true;
    try {
      const body = { name: name.value.trim(), email: email.value.trim(), template: tpl.value, ...(siteUrl.value.trim() ? { siteUrl: siteUrl.value.trim() } : {}) };
      const r = await api("POST", "/api/owner/clients", body);
      await refresh({ token: r.inviteToken, expiresAt: r.inviteExpiresAt }); // the one-time link is kept as data and drawn again on every render (so a language switch translates it too)
       say(t("ownCreated"));
    } catch (ex) { if (ex.message !== "UNAUTH") created.replaceChildren(banner("error", errText(ex.code))); submit.disabled = false; }
  } }, h("h2", { id: "ncH" }, t("ownNewTitle")), created,
    h("div", { class: "field" }, h("label", { for: "ncName" }, t("ownName")), name),
    h("div", { class: "field" }, h("label", { for: "ncEmail" }, t("ownEmailInv")), email),
    h("div", { class: "field" }, h("label", { for: "ncTpl" }, t("ownTemplate")), tpl),
    h("div", { class: "field" }, h("label", { for: "ncUrl" }, t("ownSiteUrl")), siteUrl, h("div", { class: "hint" }, t("ownSiteUrlHint"))),
    submit);

  // Search (name contains, case-insensitive) is shown from 4 clients on; it only hides list items in the page, nothing is requested.
  const items = me.tenants.map(tn => { const li = clientCard(tn); li.dataset.name = tn.name.toLowerCase(); return li; });
  const noMatch = h("p", { class: "empty", hidden: true, role: "status" }, t("ownNoMatch"));
  const search = me.tenants.length >= 4 ? h("input", { type: "search", id: "ownSearch", class: "search", autocomplete: "off", "aria-label": t("ownSearch"), placeholder: t("ownSearch"), oninput: ev => {
    const q = ev.target.value.trim().toLowerCase(); let shown = 0;
    for (const li of items) { const hit = !q || li.dataset.name.includes(q); li.hidden = !hit; if (hit) shown++; }
    noMatch.hidden = shown > 0;
  } }) : null;
  const list = me.tenants.length
    ? h("div", {}, search, h("ul", { class: "clients" }, items), noMatch)
    : h("p", { class: "empty" }, me.role === "owner" ? t("ownEmpty") : t("ownEmptyAdmin"));
  // Creating a client is owner-only on the server (tenant.create); admins just do not get the form.
  const helpCard = help ? h("section", { class: "card tour", id: "ownHelp", "aria-labelledby": "ownHelpH" }, h("h2", { id: "ownHelpH" }, t("ownHelpTitle")), h("ol", {}, ["ownHelp1", "ownHelp2", "ownHelp3", "ownHelp4", "ownHelp5"].map(k => h("li", {}, t(k)))), h("button", { type: "button", onclick: closeHelp }, t("gotIt"))) : null;
  return [h("h1", {}, t("ownTitle")), ...(helpCard ? [helpCard] : []), ...(notice ? [linkBox(notice.token, notice.expiresAt)] : []), h("p", { class: "help" }, `${t("ownCount")}: ${me.tenants.length}`), box(t("boardTitle"), list), ...(me.role === "owner" ? [form] : [])];
}
