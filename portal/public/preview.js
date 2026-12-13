/**
 * Landing-page preview inside the panel: the client sees the draft in the page's own layout, on a desktop and a phone width,
 * before publishing. It is an APPROXIMATION in a standard demo template, not the live site.
 * Safety: the DOM is built here with textContent only (no HTML parsing at all), links go through safeHref, images are blob: URLs
 * fetched through the API - nothing from the client's text can become markup, script or a third-party request.
 */

const ROLE_BY_ID = {
  headline: "hero-title", title: "hero-title", subheadline: "hero-subtitle", subtitle: "hero-subtitle",
  hero: "hero-image", heroImage: "hero-image", image: "hero-image", cta: "hero-cta", ctaText: "hero-cta-text", seoTitle: "none",
};
/** Where a field shows in the page: the site's own previewRole, else a guess from the usual field names, else an ordinary section. */
export const roleOf = (id, def) => def?.previewRole ?? ROLE_BY_ID[id] ?? (def?.type === "image" ? "gallery" : "section");

export function safeHref(v) { try { const u = new URL(v); return ["https:", "mailto:", "tel:"].includes(u.protocol) ? u.href : null; } catch { return null; } }

/**
 * What the page shows, from the schema and the current values. Pure (no DOM). Each single-place role takes the first field that
 * has it; any further text/link field becomes a section with its own heading, any further image goes to the gallery.
 */
export function buildLanding(schema, values, labelOf = id => id) {
  const m = { title: "", subtitle: "", image: "", ctaHref: null, ctaText: "", sections: [], gallery: [] }, taken = new Set();
  const v = id => (values[id] ?? "").toString();
  for (const [id, def] of Object.entries(schema)) {
    const role = roleOf(id, def);
    if (role === "none" || role === "meta") continue;
    const single = { "hero-title": "title", "hero-subtitle": "subtitle", "hero-image": "image", "hero-cta-text": "ctaText" }[role];
    if (single && !taken.has(role)) { taken.add(role); m[single] = v(id); continue; }
    if (role === "hero-cta" && !taken.has(role)) { taken.add(role); m.ctaHref = v(id) ? safeHref(v(id)) : null; continue; }
    if (def.type === "image") { if (v(id)) m.gallery.push(v(id)); continue; }
    if (v(id)) m.sections.push({ id, heading: labelOf(id, def), text: def.type === "link" ? "" : v(id), href: def.type === "link" ? safeHref(v(id)) : null, linkText: def.type === "link" ? v(id) : "" });
  }
  return m;
}

const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

/**
 * A preview box with a desktop/phone switch. `update(schema, values)` redraws the page (cheap, called on every edit).
 * ctx: { t, lang, name, loadBlob(assetId) -> Promise<url|null>, labelOf(id, def) }
 */
export function createPreview(ctx) {
  const { t } = ctx;
  let view = (typeof innerWidth === "number" && innerWidth < 700) ? "mobile" : "desktop", schema = {}, values = {}, frame = null, ro = null;
  const box = el("div", "pv"), bar = el("div", "pv-bar"), stage = el("div", "pv-stage");
  const btn = (key, text) => { const b = el("button", "ghost pv-btn", text); b.type = "button"; b.addEventListener("click", () => { view = key; sync(); draw(); }); return b; };
  const bDesk = btn("desktop", t("pvDesktop")), bMob = btn("mobile", t("pvMobile"));
  const sync = () => { bDesk.setAttribute("aria-pressed", String(view === "desktop")); bMob.setAttribute("aria-pressed", String(view === "mobile")); };
  bar.append(el("span", "pv-label", t("pvViewAs")), bDesk, bMob);
  box.append(bar, el("p", "help", t("pvCaption")), stage); sync();

  function fit() {
    if (!frame) return;
    const logical = view === "mobile" ? 390 : 1200, w = stage.clientWidth || logical, s = Math.min(1, w / logical);
    frame.style.width = `${logical}px`; frame.style.marginInline = s >= 1 ? "auto" : "0"; /* a phone narrower than the box is centered */
    frame.style.transformOrigin = ctx.lang === "he" ? "top right" : "top left"; frame.style.transform = `scale(${s})`;
    stage.style.height = `${Math.ceil(frame.offsetHeight * s) + 2}px`;
  }
  function draw() {
    const m = buildLanding(schema, values, ctx.labelOf);
    frame = el("div", `landing ${view}`); frame.setAttribute("role", "group"); frame.setAttribute("aria-label", t("pvAria"));
    const top = el("div", "lp-bar"); top.append(el("strong", "lp-name", ctx.name || ""), el("span", "lp-nav", t("pvNav")));
    const hero = el("div", "lp-hero"), text = el("div", "lp-text");
    const h1 = el("h1", m.title ? "" : "ph", m.title || t("pvTitleEmpty")); h1.dir = "auto"; text.append(h1);
    if (m.subtitle) { const p = el("p", "lp-sub", m.subtitle); p.dir = "auto"; text.append(p); }
    if (m.ctaHref) { const a = el("a", "lp-cta", m.ctaText || t("pvCta")); a.href = m.ctaHref; a.rel = "noopener noreferrer"; a.target = "_blank"; a.dir = "auto"; text.append(a); }
    hero.append(text);
    const media = el("div", "lp-media");
    if (m.image) { const img = el("img"); img.alt = ""; media.append(img); ctx.loadBlob(m.image).then(u => { if (u) { img.onload = fit; img.src = u; } }); } else media.append(el("div", "lp-img ph", t("pvImageEmpty")));
    hero.append(media);
    frame.append(top, hero);
    for (const s of m.sections) {
      const sec = el("section", "lp-sec"); const hd = el("h2", "", s.heading); hd.dir = "auto"; sec.append(hd);
      if (s.href) { const a = el("a", "", s.linkText); a.href = s.href; a.rel = "noopener noreferrer"; a.target = "_blank"; sec.append(a); } else { const p = el("p", "", s.text); p.dir = "auto"; sec.append(p); }
      frame.append(sec);
    }
    if (m.gallery.length) { const g = el("section", "lp-gallery"); for (const id of m.gallery) { const img = el("img"); img.alt = ""; g.append(img); ctx.loadBlob(id).then(u => { if (u) { img.onload = fit; img.src = u; } }); } frame.append(g); }
    frame.append(el("footer", "lp-foot", `© ${ctx.name || ""}`));
    stage.replaceChildren(frame); fit();
    if (!ro && typeof ResizeObserver !== "undefined") { let last = stage.clientWidth; ro = new ResizeObserver(() => { if (stage.clientWidth !== last) { last = stage.clientWidth; fit(); } }); ro.observe(stage); }
  }
  return { el: box, update(s, v) { schema = s; values = v; draw(); }, get view() { return view; } };
}
