/**
 * PageLoom-branded account e-mails (address verification, password reset) in Hebrew and English. NOT WIRED to any sender: the portal still uses the
 * identity service's own e-mails. See docs/client-portal/ACCEPTANCE-REMEDIATION-PLAN.md for what wiring needs (mail provider, DNS, secret, approval).
 * Pure functions only, so the wording and escaping can be tested without sending anything.
 */
export type EmailKind = "verify" | "reset";
export type EmailLang = "he" | "en";
export const SENDER_NAME = "PageLoom";

const COPY = {
  he: {
    dir: "rtl", hello: "שלום,", sign: "צוות PageLoom",
    verify: { subject: "PageLoom: אימות כתובת האימייל", lead: "כדי להשלים את ההרשמה, אשרו את כתובת האימייל.", button: "אימות הכתובת", ignore: "אם לא נרשמתם, אפשר להתעלם מההודעה." },
    reset: { subject: "PageLoom: איפוס סיסמה", lead: "התקבלה בקשה לבחור סיסמה חדשה לחשבון.", button: "בחירת סיסמה חדשה", ignore: "אם לא ביקשתם זאת, התעלמו מההודעה והסיסמה לא תשתנה." },
    fallback: "אם הכפתור לא עובד, העתיקו את הקישור לדפדפן:",
  },
  en: {
    dir: "ltr", hello: "Hello,", sign: "The PageLoom team",
    verify: { subject: "PageLoom: confirm your e-mail address", lead: "To finish creating your account, confirm your e-mail address.", button: "Confirm address", ignore: "If you did not sign up, you can ignore this message." },
    reset: { subject: "PageLoom: reset your password", lead: "We received a request to choose a new password for your account.", button: "Choose a new password", ignore: "If you did not ask for this, ignore this message and your password stays the same." },
    fallback: "If the button does not work, copy this link into your browser:",
  },
} as const;

const esc = (s: string) => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

export function buildAccountEmail(kind: EmailKind, lang: EmailLang, link: string) {
  if (new URL(link).protocol !== "https:") throw new Error("e-mail links must be https");
  const c = COPY[lang], k = c[kind], href = esc(link);
  return {
    fromName: SENDER_NAME,
    subject: k.subject,
    text: [c.hello, "", k.lead, "", link, "", k.ignore, "", c.sign].join("\n"),
    html: `<!doctype html><html lang="${lang}" dir="${c.dir}"><body style="font-family:Arial,sans-serif;color:#1c2333;line-height:1.5">`
      + `<p style="font-size:20px;font-weight:bold;color:#2f4bd8">PageLoom</p><p>${c.hello}</p><p>${k.lead}</p>`
      + `<p><a href="${href}" style="display:inline-block;background:#2f4bd8;color:#ffffff;padding:12px 20px;border-radius:8px;text-decoration:none">${k.button}</a></p>`
      + `<p style="font-size:13px">${c.fallback}<br><span dir="ltr">${href}</span></p><p style="font-size:13px">${k.ignore}</p><p>${c.sign}</p></body></html>`,
  };
}
