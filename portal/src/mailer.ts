/**
 * Outgoing e-mail through one HTTPS provider (Resend's REST API; no SDK). OFF unless the service is started with MAIL_API_KEY, MAIL_FROM and
 * MAIL_OWNER, so nothing is sent by default. Logs never carry an address, a link or a message body.
 */
export interface Mail { to: string; subject: string; text: string; html: string }
export type SendResult = { ok: true; id: string | null } | { ok: false; status: number | null };
export interface MailerOptions { apiKey: string; from: string; fetch?: typeof fetch; wait?: (ms: number) => Promise<unknown> }

const ENDPOINT = "https://api.resend.com/emails";

/** `key` names the event ("round-t-s-1"), not the attempt: the provider drops a second send with the same key for 24 hours, so a retry cannot duplicate. */
export function createMailer(o: MailerOptions) {
  const post = o.fetch ?? fetch, wait = o.wait ?? (ms => new Promise(r => setTimeout(r, ms)));
  return async function send(mail: Mail, key: string): Promise<SendResult> {
    let status: number | null = null;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const r = await post(ENDPOINT, {
          method: "POST", redirect: "error", signal: AbortSignal.timeout(8000),
          headers: { authorization: `Bearer ${o.apiKey}`, "content-type": "application/json", "idempotency-key": key },
          body: JSON.stringify({ from: o.from, to: [mail.to], subject: mail.subject, text: mail.text, html: mail.html }),
        });
        status = r.status;
        if (r.ok) return { ok: true, id: ((await r.json().catch(() => ({}))) as { id?: string }).id ?? null };
        await r.body?.cancel();
        if (status !== 429 && status < 500) break; // a refused request will be refused again
      } catch { status = null; }
      if (attempt < 3) await wait(500 * attempt);
    }
    console.error(JSON.stringify({ severity: "ERROR", event: "portal.mail_failed", key, status })); // an alert policy watches this line
    return { ok: false, status };
  };
}
