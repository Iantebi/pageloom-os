// PageLoom enquiry form wiring (no client content in this file). Finds <form data-pl-form="enquiry">, validates like the original page did,
// and POSTs plain JSON to {api}/public/{siteId}/enquiry. It only reads field values and sets textContent / hidden / the swapped-in
// thank-you markup (a <template> that ships inside the page); it never builds HTML from user input and never touches links.
const SITE_ID = /^[A-Za-z0-9_-]{32}$/;
const MSG = {
  name: "נשמח לדעת איך קוראים לך.", phone: "אפשר להשאיר מספר טלפון תקין, כדי שאוכל לחזור אלייך.", email: "כתובת האימייל לא נראית תקינה.",
  message: "כמה מילים על מה שאת מחפשת יעזרו לי לחזור אלייך מדויקת.", consent: "כדי לשלוח צריך לאשר שהפרטים יישמרו לצורך מענה לפנייה.", failed: "משהו לא עבד בשליחה. אפשר לנסות שוב, או לכתוב לי בוואטסאפ.", busy: "נשלחו הרבה פניות ממכשיר זה. אפשר לנסות שוב מאוחר יותר, או לכתוב לי בוואטסאפ.",
};

/** Label of the consent wording shown next to the checkbox; bump it whenever that wording changes (stored with each enquiry as evidence). */
export const CONSENT_VERSION = "dear-form-1";

/** Pure: returns the payload to send, or { error } with the message to show. Same rules as the original page. */
export function buildPayload(v) {
  const name = (v.name || "").trim(), phone = (v.phone || "").trim(), email = (v.email || "").trim(), message = (v.message || "").trim();
  if (name.length < 2) return { error: MSG.name };
  if (!/^[0-9+\-\s()]{7,20}$/.test(phone)) return { error: MSG.phone };
  if (email && !/^\S+@\S+\.\S+$/.test(email)) return { error: MSG.email };
  if (message.length < 5) return { error: MSG.message };
  if (v.consent !== true) return { error: MSG.consent }; // an explicit tick is required; it is never assumed
  return { payload: { name, phone, ...(email ? { email } : {}), message, consent: true, consentVersion: CONSENT_VERSION, website: v.website || "" } };
}

export function wire(root = document) {
  const form = root.querySelector('form[data-pl-form="enquiry"]');
  if (!form) return false;
  const cfg = root.documentElement.dataset, api = cfg.plApi || "", siteId = new URLSearchParams(location.search).get("site") || cfg.plSite || "";
  const err = form.querySelector("[data-pl-form-error]"), btn = form.querySelector('button[type="submit"]'), idleLabel = btn.textContent;
  const show = text => { err.textContent = text; err.hidden = !text; };
  const val = id => form.querySelector("#" + id)?.value ?? "";
  form.addEventListener("submit", async e => {
    e.preventDefault(); show("");
    const r = buildPayload({ name: val("dear-name"), phone: val("dear-phone"), email: val("dear-email"), message: val("dear-message"), website: val("dear-website"), consent: form.querySelector("#dear-consent")?.checked === true });
    if (r.error) return show(r.error);
    if (!SITE_ID.test(siteId)) return show(MSG.failed);
    btn.disabled = true; btn.textContent = "שולחת...";
    try {
      const res = await fetch(`${api}/public/${siteId}/enquiry`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(r.payload) });
      if (res.status === 201) {
        const sent = root.getElementById("pl-enquiry-sent").content.cloneNode(true);
        const title = sent.querySelector("h3"), first = r.payload.name.split(" ")[0];
        if (title && first) title.textContent = `תודה, ${first}!`;
        form.replaceWith(sent); return;
      }
      show(res.status === 429 ? MSG.busy : MSG.failed);
    } catch { show(MSG.failed); }
    btn.disabled = false; btn.textContent = idleLabel;
  });
  return true;
}
if (typeof document !== "undefined") wire();
