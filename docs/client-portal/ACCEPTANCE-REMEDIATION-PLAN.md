# Portal acceptance: remediation plan

Written 2026-12-30. Nothing here is applied to production. **The portal is not ready for client delivery** until the acceptance run in section 7 passes on production.
Every phase that touches production, DNS, permissions or a paid service needs its own explicit approval (root `CLAUDE.md`).

## 1. Status
| Item | State |
|---|---|
| Unsent review notes survive refresh and reconnect | code and browser check on local demo data |
| Invitation created / sent / opened / registered, feedback started | code and tests |
| E-mail alerts for opened, registered, started | policy files in `portal/deploy/alerts/`, not applied |
| Branded account e-mails | templates and tests in `portal/src/email-templates.ts`, not wired |
| Draft recovery after closing the browser offline | investigated, not built (section 2) |
| Separate review-site login and platform branding | plan (section 3) |

## 2. Draft recovery after the browser is closed while offline
Today unsent text lives in the tab's `sessionStorage`. It survives refresh and reconnect, not closing the tab. The page asks before closing, but mobile browsers (iOS Safari in particular) often skip that question.

Constraint: the review overlay runs on the client site's origin, so anything it stores is readable by any script of that site, and stays on shared devices. The test suite deliberately forbids `localStorage` in the overlay. Moving the same plain text to IndexedDB would pass that test while breaking its purpose, so it was not done.

Proposed design, **encrypted local drafts**:
1. When a review session starts, the server returns a draft key: HMAC(server secret, tenant, site, user, round).
2. The overlay imports it as a non-extractable AES-GCM key, held in memory only. Each unsent note is written to `localStorage` as ciphertext with a random IV.
3. After reopening, the client opens the review from the portal again (signed in, online). The same user gets the same key, drafts are decrypted, sent and deleted.
4. Drafts expire after 7 days and are deleted on round submit.

Security: a device holder or another script reading storage gets ciphertext only. A malicious script on the site *during* an active review can still read what is typed, as it can today. Losing access to the account loses the drafts.
Needs: a new server secret, a permission for the API to read it, and an approved change to the test rule (allow `localStorage` for ciphertext only, with a test that no plain text is stored). About 1 to 2 days of work.
Not solved by this: reopening while still offline (the review tools cannot authenticate offline).

Alternative at no cost: accept the limit and say in the review panel that unsent text is lost if the page is closed. Recommended first step; build encryption only if real clients work offline.

## 3. Removing the separate review login and platform branding
The private review copy asks for a platform login because of its visibility setting; the public pages in the site's source do not require sign-in themselves. The login screen is in English, and media files load from the builder platform's addresses.

| Option | Removes login | Removes all platform addresses | Main risk |
|---|---|---|---|
| A. Set the review copy to public | yes | no | anyone with the address sees the unpublished site; permission change |
| B. Host a static copy on PageLoom's Firebase Hosting | yes | yes | build work; copy must be rebuilt after site changes |

Recommended: **B**, which also matches "the builder builds, Firebase hosts".
1. Work from a copy of the source in a private repository; never from the live app.
2. Prerender the public pages (the source is a server-rendered app); drop sign-in pages and the platform SDK.
3. Copy images and video into the build and rewrite their addresses; fail the build if a platform address remains.
4. Point the enquiry form at the portal's existing public enquiry endpoint, or disable it in the review copy.
5. Publish to a separate Hosting site with `noindex`, under a PageLoom address; register that origin for the tenant.

Access control: static hosting has no login. An unguessable address plus `noindex` hides the copy but does not protect it. If the unpublished site is sensitive, serve it through a small Cloud Run gate that sets a short session cookie after the portal's review token is checked (about 1 more day).
The client's content must be approved for this copy by the site owner. About 2 to 3 days for one site. Custom address needs a DNS record.

Option A is a stop-gap only, and does not meet the no-branding requirement.

## 4. Branded e-mail
Google blocks template editing for this project, and the live senders are the service defaults. Two routes:
- **Ask Google to unlock** (`FIREBASE-SUPPORT-REQUEST-TEMPLATES.md`): free, unknown timing; sender domain still needs DNS records.
- **The portal sends its own e-mails** (recommended): the server creates the action link with the Admin SDK, builds the message with `email-templates.ts`, and sends it through a mail provider.

Configuration to prepare:
| Setting | Value |
|---|---|
| Sender name | PageLoom |
| Sender address | `no-reply@` on a dedicated subdomain such as `mail.pageloom.co.il` |
| Reply-to | a business mailbox (owner to choose) |
| DNS | the provider's SPF and DKIM records on that subdomain, plus DMARC; the root mail records stay as they are |
| Secret | provider API key in Secret Manager (name only in the repo: `MAIL_API_KEY`) |
| Link page | `https://portal.pageloom.co.il/auth/action`, a page to build that applies the code in PageLoom design |

Work: two rate-limited endpoints (send verification, send reset) that answer identically whether or not an account exists; the action page; switching the sign-up and reset calls; logging without addresses or links. About 2 days.
Security: these endpoints can be abused to flood a mailbox, so limit per address and per IP. The provider sees recipient addresses and one-time links, so it becomes a data processor. Keep its link tracking off, because tracking rewrites one-time links.

## 5. Notifications and activity
The portal's owner screens are the record of what happened; e-mail alerts are a nudge. Log alerts are rate limited (one per policy per 5 minutes) and can group events.
To apply after approval, per file in `portal/deploy/alerts/`, adding the existing e-mail channel:
```
gcloud alpha monitoring policies create --project=PROJECT --policy-from-file=FILE --notification-channels=CHANNEL
```
Apply after deploying the code. "Sent" raises no alert because the owner records it. "Opened" also fires when the owner opens the link themselves.

## 6. Cost and order
Prices were looked up on 2026-12-30 and must be re-checked before buying.
| Item | Expected monthly cost |
|---|---|
| Alerts | none (the runbook records monitoring alerts as free until September 2027 at the earliest) |
| Static review hosting | within Hosting's free allowance at one client's volume; heavy video traffic is billed per GB |
| Mail provider | Resend free tier: 3,000 a month, 100 a day, at no cost. Alternative: ImprovMX Premium, about 9 USD |
| Secrets | cents |
| Drafts, gate service | within current Cloud Run use; not separately priced |

Order: (1) deploy the merged code and apply alerts; (2) static review copy; (3) branded e-mail; (4) acceptance run; (5) encrypted drafts only if needed.

## 7. Production acceptance (must all pass)
With a test client and test mailbox, on a real iPhone and a real Android phone, in Hebrew and English:
invitation created, marked sent, received; opened; registration; verification e-mail from PageLoom; sign-in; review opens with no other login; notes with attachment; offline edit and refresh; submit; owner sees comments, files and all five times; alert e-mails arrive; second client cannot see the first; no duplicate records; no platform name or address anywhere the client looks.
