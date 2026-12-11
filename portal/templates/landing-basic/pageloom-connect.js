// PageLoom connector. Fills a template with the PUBLISHED content of one client site. It changes only text, image source,
// link target and the "hidden" state of elements that carry a data-pl attribute; it never touches styles, classes or structure,
// so the template's design stays exactly as designed. Values are always set as text (no HTML is ever parsed).
const IMAGE_PATH = /^v[1-9][0-9]{0,8}\/[0-9a-f-]{36}\.webp$/;
const SITE_ID = /^[A-Za-z0-9_-]{32}$/;
const safeLink = v => { try { return ["https:", "mailto:", "tel:"].includes(new URL(v).protocol) ? new URL(v).href : null; } catch { return null; } };

/** Pure: what to put where. `published` is latest.json's content ({ version, types, values }); empty values are skipped, so the
 *  template's own sample content stays visible until the client publishes something for that place. */
export function planUpdates(published, apiBase = "", siteId = "") {
  const out = [], types = (published && published.types) || {}, values = (published && published.values) || {};
  for (const [key, type] of Object.entries(types)) {
    const v = values[key];
    if (type === "text" && typeof v === "string" && v) out.push({ key, kind: "text", value: v });
    else if (type === "link" && typeof v === "string" && v) { const href = safeLink(v); if (href) out.push({ key, kind: "link", value: href }); }
    else if (type === "image" && v && typeof v === "object" && typeof v.path === "string" && IMAGE_PATH.test(v.path)) out.push({ key, kind: "image", value: `${apiBase}/public/${siteId}/${v.path}`, width: v.width ?? null, height: v.height ?? null });
  }
  return out;
}

export async function connect(root = document) {
  const cfg = root.documentElement.dataset, api = cfg.plApi || "", siteId = new URLSearchParams(location.search).get("site") || cfg.plSite || "";
  const status = root.querySelector("[data-pl-status]");
  if (!SITE_ID.test(siteId)) { if (status) status.textContent = "מזהה אתר לא תקין"; return null; }
  let published;
  try { const r = await fetch(`${api}/public/${siteId}/latest.json`, { cache: "no-store" }); if (!r.ok) { if (status) status.textContent = "אין עדיין תוכן מפורסם"; return null; } published = await r.json(); }
  catch { if (status) status.textContent = "שגיאת טעינה"; return null; }
  for (const u of planUpdates(published, api, siteId)) {
    for (const el of root.querySelectorAll(`[data-pl="${u.key}"]`)) {
      if (u.kind === "text") el.textContent = u.value;
      else if (u.kind === "link") el.href = u.value;
      else if (u.kind === "image") { el.src = u.value; if (u.width && u.height) { el.width = u.width; el.height = u.height; } }
    }
    for (const el of root.querySelectorAll(`[data-pl-label-for="${u.key}"]`)) if (u.kind === "text") el.textContent = u.value; // e.g. the button text
  }
  if (status) status.textContent = `גרסה ${published.version}`;
  return published;
}
if (typeof document !== "undefined") connect();
