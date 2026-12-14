# PageLoom Feedback: demo guide, hand-over and go-live checklist

Everything here ran on local emulators with dummy data. Nothing is deployed, no cloud resource exists for it, and no client site (including Ramona) was touched.
Branch `feat/feedback-module-20261212` (local commits only). Module reference: [FEEDBACK-MODULE.md](FEEDBACK-MODULE.md).

## 1. Run the demo (about 2 minutes, in a normal terminal)
Needs JDK 21 (the script picks the default Adoptium path). From `portal/`:
```powershell
.\run-demo.ps1
```
It starts Auth + Firestore + Storage emulators, seeds dummy tenants, opens **round 1** for tenant A, and prints a line:
`REVIEW DEMO (dummy data): http://127.0.0.1:8788/review/#pl-review=plr_...` (a one-hour review link for the dummy client, bound to the dummy site's origin).
Dummy accounts (password `Dummy-pass-123!`, from `run-demo.ps1`): `clienta@`, `clientb@`, `admin@`, `owner@` `example.test`. Portal: `http://127.0.0.1:8787/`.

## 2. Walkthrough (what to look at)
0. **English / LTR page**: the same demo with an English page is at `http://127.0.0.1:8788/review-en/#pl-review=plr_...` (use the printed token). Use it, and a narrow window or phone emulation, to check LTR and the mobile sheet.
1. **Visitor view**: open `http://127.0.0.1:8788/review/` with no link: the page is plain, no review tools, nothing extra loaded except the inert one-line loader.
2. **Client review**: open the printed link. The address is cleaned at once. Press the round button (bottom corner), click the headline, a paragraph, an image or the button: a side panel (bottom sheet on a phone) opens. Pick replace/add/remove/correct, write a comment or replacement text, optionally attach an image. It autosaves; numbered pins appear on the page; reload and the notes are still there. Submit the round (confirm): it is locked server-side and the tools become read-only.
3. **Staff**: sign in to the Portal as `admin@` or `owner@`. Under the editor, "Feedback dashboard" lists the site as "Waiting for the team". Open it: see location, text, attachments; set each request to done or out of scope (with a reason), complete the round, optionally open round 2 (needs a site version reference).
4. **Client approval**: sign in as `clienta@` (the demo designates this dummy client as approver; in real use the owner ticks the approver in the staff detail view first, otherwise the screen says no approver is set). After a completed round the approval statement and confirm box appear. Approve, then download the record (JSON): it states who approved, when, the statement text and recomputed hashes (`digestValid`, `roundsUnchangedSinceApproval`).
5. **Notification**: the server console prints one line `{"severity":"NOTICE","event":"feedback.round_submitted",...}` per submitted round, and `feedback.approved` when the final approval is recorded.
6. **Isolation**: `clientb@` sees nothing of tenant A (404 on every route); a review link only works for its own site and only from its own origin.

## 3. Security summary (what is enforced, where)
- Firestore and Storage are closed to browsers; all access goes through the API (`authorize()` single decision point, strict tenant isolation, 404 for foreign tenants, provisioning self-check now covers the six feedback actions).
- Round lock, round limit (2), completion rule and create-only approval are enforced in Firestore transactions, not in the UI.
- Review tokens: opaque, 60 minutes, hash-only storage, one tenant + one site + one registered origin, feedback routes only (never approval, minting, content, enquiries), authority re-read each request.
- Attachments: images only, 5 MB, quarantine, scan, re-encode to WebP, served only to authorized members, with sandbox headers; a referenced attachment cannot be deleted.
- Overlay: closed shadow DOM, text only via `textContent`, blocks the site's own links/forms while reviewing, never changes site content. Clients have no way to edit the site through this module.

## 4. Tests
`portal/test/feedback.test.ts` (24), `feedback-attachments.test.ts` (9), `review-session.test.ts` (12), `feedback-admin.test.ts` (8). Full portal suite: 339 passed, 4 skipped; three files (`e2e-client`, `independence`, `scan-secrets`) fail on startup with `SyntaxError` importing a script that begins with `#!` (not touched by this work; not verified on the unmodified branch). Run tests from the Terminal panel: the Firestore emulator does not start from Claude's own shell here.

## 5. Known limits and decisions still open
- Not built: client-facing email (staff alerts are prepared as a script, not applied), a scheduled retention run (the policy and purge code exist, see FEEDBACK-MODULE.md; nothing calls it automatically), an "unlock/reopen round" path, SRI hash on the loaded overlay, purge of expired review sessions, per-item attachment bytes in the export.
- Direct-to-bucket uploads (production mode) need the client site's CSP to allow `storage.googleapis.com`.
- Not yet checked on a real phone or in Safari/Firefox; the browser check used the in-app browser only.
- The approval is documented consent, not a qualified e-signature: **legal review needed** before relying on it contractually (statement wording is version 1, Hebrew and English).
- Cost: estimate below ~1 NIS per tenant per month on top of the Portal's documented cost. This is an estimate, not measured.

## Verification record (2026-12-13, dummy data only)

After merge of the Client Portal and Feedback PRs: Portal suite 344 passed / 4 skipped (3 files cannot import a `#!` script on Windows; they pass in CI on Linux), typecheck clean, CI green. Browser pass on the local demo: Hebrew desktop (full flow earlier), English desktop and mobile (select image and heading, two notes in one round, autosave, recovery after reload, token stripped from the address). Server-side locking, two rounds, completion rules, approval digest and tenant isolation are covered by the automated tests. Not checked: real phone, Safari, Firefox, image upload through the browser file picker (covered by tests).

> Site integration requirements (tag, origin, CSP, checklist): [FEEDBACK-INTEGRATION-STANDARD.md](FEEDBACK-INTEGRATION-STANDARD.md). One consolidated activation plan with approval phrases, costs and rollback: [../ACTIVATION-PLAN.md](../ACTIVATION-PLAN.md).

## 6. Go-live checklist for Ramona (every step needs your explicit approval; none has been started)
Ramona is a Base44 site. Per the architecture decision, Base44 builds the site and Firebase/GCP only hosts the backend. Order matters:
1. **Decide**: legal wording review.
2. **Portal in the cloud**: deploy the Client Portal (with the feedback module) to the production-like project. This is a production change: fresh, scope-specific approval for functions and hosting (see root `CLAUDE.md`); also the rules/IAM steps already documented in `PRODUCTION-READINESS.md`. Costs: see `PRODUCTION-COST-ESTIMATE.md`.
3. **Tenant for Ramona**: provision the tenant and site; add the client contact (invitation). Register Ramona's site origin(s) in the site's `allowedOrigins` (exact origin, https).
4. **Alert**: run `scripts/ops/feedback-alerts.sh` (dry run first, then `--execute --channel <existing email channel>`): log-based alerts for `feedback.round_submitted` and `feedback.approved` to the existing email channel (production monitoring change, needs approval: `APPROVE PRODUCTION MONITORING: FEEDBACK ALERTS`).
5. **Base44 change**: add the one-line loader tag (`<script src="https://PORTAL/feedback/loader.js" data-tenant=".." data-site="main" defer>`) in a Base44 **checkpoint**; check the app's content-security settings allow the Portal origin for scripts and API calls. Publishing the app is a production change: approval, a fresh backup refresh afterwards (backup policy), and a pre-publish check that visitors see no difference.
6. **Dry run on a staging copy first** (not the live site): open round 1, one full round with test notes, then remove the test data. Ramona must not receive any real message or enquiry from the test.
7. **Open round 1 for real**: set the site version reference to the published checkpoint id, give the client the Portal link.
8. **After approval**: download the JSON record, store it with the client file (private storage, never in the public repo), and remember that attachment files are purged by the retention policy (12 months after approval); the downloaded record keeps everything else.
