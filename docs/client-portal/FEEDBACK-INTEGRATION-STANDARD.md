# Feedback integration standard for a client site (Base44 or any host)

Verified against the merged code and tests (2026-12-14). Generic: no client names or ids. Reference: [FEEDBACK-MODULE.md](FEEDBACK-MODULE.md).

## What a site needs (the whole integration surface)

1. **One script tag** in the site, once, on every page that should be reviewable:
   `<script src="<PORTAL-ORIGIN>/feedback/loader.js" data-tenant="<TENANT>" data-site="main" defer></script>`
   The loader is inert for ordinary visitors: without a review link in the address (`#pl-review=...`) or a running review in the tab, it does nothing and loads nothing else.
2. **The site's exact HTTPS origin registered** in the tenant's site record (`allowedOrigins`, for example `https://www.example.com`, no path, no wildcard). A review link only works from a registered origin; a different origin is refused (`ORIGIN_NOT_ALLOWED`).
3. **If the site sets a Content-Security-Policy:** allow the Portal origin in `script-src` and `connect-src`; if direct uploads are used, also `storage.googleapis.com` in `connect-src`. Sites without a CSP need nothing.
4. **Stable element ids (optional, recommended):** the overlay records a locator for the clicked element (stable id when present, otherwise a structural path). Give key blocks an `id` so a request still finds its element after the site is rebuilt.
5. **A version reference:** set the site's version reference to the published checkpoint id when a round opens, so each request is tied to a known version.

No Base44 SDK, no Base44 runtime and no change to the site's content or data is involved.

## Who can do what (enforced server-side, covered by tests)

| Need | How it works |
|---|---|
| Authorized review button | A signed-in client of that tenant sees **Start review** in the Portal while a round is open. It mints a 60-minute, single-site, single-origin token and opens the registered site with it. Staff and anonymous visitors get no token. |
| Visual annotations | On the site the overlay shows numbered markers and a side panel (bottom sheet on a phone): pick replace, add, remove or correct, write text, attach images. Autosaves. |
| Two full revision rounds | Round 1 and round 2 each: open, client edits, client submits (lock), staff resolve every request (done or out of scope), round completes. A third round cannot be opened (transaction-enforced). |
| Final approval | Only a client user the owner designated for the tenant (at most two) can approve, from the Portal, after the last round is completed. The record (statement version, hashes, approver) is exported as JSON. Review links can never approve. |
| Staff view | Dashboard lists sites and rounds, resolve requests, export, designate approvers (owner only), purge attachments on request. |
| Notifications | Two structured log lines (`feedback.round_submitted`, `feedback.approved`); staff email alerts are prepared as a script and are not applied until approved. |
| Language and devices | Hebrew RTL and English LTR, desktop and mobile layouts. |

## Evidence and limits

- Tests: the Feedback files (`feedback`, `feedback-attachments`, `feedback-admin`, `feedback-approvers`, `feedback-retention`, `review-session`) pass on the local emulators. A browser pass on dummy data covered Hebrew and English, desktop and mobile, attachments, submit lock, staff dashboard and approval.
- Not verified: a real phone, Safari and Firefox; a real Base44 page with its real CSP (the check used a dummy page); direct-to-bucket upload under a strict CSP.
- Not built: a script integrity (SRI) hash for the loader; purge of expired review sessions (they expire by time and are rejected, only the records remain); client-facing email.

## Checklist for each new site

- [ ] Tenant and site exist; exact origin registered; no wildcard.
- [ ] Loader tag added in a Base44 checkpoint (draft first), not published until the staging check passes.
- [ ] CSP checked (if any); a review link opened from the site works and the tag is inert without it.
- [ ] Approver designated by the owner (or the client sees "no approver" and cannot approve).
- [ ] Dry run on a staging copy: open round 1, test notes, remove test data; no real enquiry or message sent.
- [ ] Round 1 opened for real with the version reference set.
