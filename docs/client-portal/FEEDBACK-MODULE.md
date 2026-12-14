# PageLoom Feedback module (visual review and approval)

> Branch `feat/feedback-module-20261212`, cut from `feat/client-panel-20261203` at `f2a1f39`. Emulator and dummy data only.
> No deploy, no cloud resource, no change to Ramona or any client site. Local commits only.

## Status
| Phase | Scope | State |
|---|---|---|
| 1 | Data model, authorization, server-side round lock, approval record, API | **done** (24 emulator tests) |
| 2 | Attachments through the existing signed-upload, quarantine and scan pipeline | **done** (9 tests) |
| 3 | Overlay and loader (token-gated) on a dummy page, Hebrew RTL / English LTR, mobile and desktop | **done** (12 tests + browser check) |
| 4 | Admin dashboard, submit notification, approval export | **done** (8 tests + browser check) |
| 5 | Isolated prototype demo with dummy data, hand-over notes, Ramona go-live checklist | **done**: see [FEEDBACK-DEMO-AND-GOLIVE.md](FEEDBACK-DEMO-AND-GOLIVE.md) |

## Data (Firestore, deny-all to browsers; Admin SDK only)
- `tenants/{t}/feedback/{siteId}`: `maxRounds` (2), `roundsOpened`.
- `.../rounds/{n}`: `status` open → submitted → in_progress → completed, `siteVersion`, `nextNumber`, `itemCount`, `itemsHash`, who/when.
- `.../rounds/{n}/items/{id}`: per-round number, `type` (replace/add/remove/correct), `locator`, comment, replacement text, attachment ids, `revision`, `adminStatus`.
- `.../approval/final`: create-only record with a SHA-256 digest over every round's items hash.

## Rules enforced in transactions on the server
1. Only the client writes, submits and approves. Staff open rounds, work items and complete rounds, and never author or approve for the client.
   **Who may approve (decided 2026-12-13):** only client users the OWNER designated for that tenant (at most two). With nobody designated nobody can approve (`NO_APPROVER_SET`); other client users get `NOT_AN_APPROVER`; staff and review links never approve. The list is `feedbackApprovers` (uids) on the tenant document, written only by `PUT .../feedback/approvers` (owner only; each uid must be an enabled client member of exactly that tenant; audited). Staff read it with `GET .../feedback/approvers`. The approval record stores the approver's name and email as they were at that moment (not part of the digest, so earlier approvals stay valid). Code: `src/feedback-approvers.ts`.
2. Every item write re-reads the round and refuses with `ROUND_LOCKED` unless it is `open` (tested with a submit racing 12 concurrent writes).
3. Round n+1 opens only after round n is `completed`, never beyond `maxRounds` (2), never after approval.
4. A round completes only when every item is `done` or `out_of_scope` (out-of-scope needs a written reason).
5. Final approval needs the latest round completed, the exact statement version (currently 2), and can be created once. It records the exact statement text, the approved site version and the round history. It does **not** authorize publishing: that is a separate, later, create-only record (`POST .../feedback/publish-authorization`, designated approver only, only after approval, tied to the approval digest); both appear in the export.
6. Autosave is revision-checked (`REVISION_CONFLICT` on a stale save). Item numbers are per round, sequential and never reused.
7. Caps: 500 items per round, 5 attachments per item. Request bodies are strict (a client cannot set status, number, owner, round or tenant).
8. Free text is plain text. Every UI that shows it must use `textContent`.

## API (all under `/api/tenants/:tenantId/sites/:siteId/feedback`)
`GET /` · `POST /rounds` (staff) · `GET|POST /rounds/:n/items` · `PUT|DELETE /rounds/:n/items/:id` · `POST /rounds/:n/submit` · `PUT /rounds/:n/items/:id/status` (staff) · `POST /rounds/:n/complete` (staff) · `POST /approval`.

## Known gaps (planned)
- (Resolved) attachment ownership/scan state are verified since phase 2; the submit notification is a structured log line since phase 4 (the alert on it is a cloud change, not yet approved).
- The approval documents consent but is not a legal e-signature: legal review before contractual use.
- The Firestore emulator does not start from Claude's own shell on this machine: run the tests from the Terminal panel.

## Phase 2: attachments (done, emulator only)

- Same upload, quarantine, scan and re-encode pipeline as site images (images only, 5 MB, re-encoded to WebP, metadata stripped), reached through
  `/api/tenants/:t/sites/:s/feedback/attachments` (POST, PUT blob, finalize, GET status, GET file, DELETE).
- Assets carry `kind: "feedback"` and `siteId`; the content and feedback route families only ever see their own kind (the other kind looks like 404).
  Separate quota (`FEEDBACK_QUOTA`: 10 open uploads, 300 files, 400 MB) so feedback can never use up the content quota.
- Only the client uploads/deletes (`feedback.write`); staff read (`feedback.read`).
- An item may reference only clean feedback attachments of its own tenant and site, each once (`INVALID_ATTACHMENT`), checked inside the item transaction.
- An attachment referenced by any item cannot be deleted (`ASSET_IN_USE`); after submit the round is locked, so a submitted reference is permanent.
- **Retention (decided 2026-12-13, built, not scheduled):** attachment files are deleted 12 months after final approval, or 90 days after the last activity when a review never reaches approval; staff can also purge one site on request. Request text, locators, hashes, timestamps and the approval record are never deleted, and the approval digest stays valid (it covers attachment ids, not bytes). The export marks each deleted file `purged` with date and reason. Code: `src/feedback-retention.ts`. Routes: `POST /api/tenants/:t/sites/:s/feedback/attachments/purge` (staff, `{dryRun?}`, deletes by default) and `POST /api/feedback/retention` (owner only, **dry run unless `{"dryRun": false}`**). Nothing runs it automatically: a scheduler is cloud infrastructure and needs its own approval.

## Phase 3: review overlay and loader (done, emulator + dummy page only)

- `portal/public/feedback/loader.js`: one-line embed on the client site. Inert for visitors; acts only with `#pl-review=<token>` in the address (or a review already running in that tab). Moves the token out of the address bar and history at once; keeps it in `sessionStorage` of that tab only.
- `portal/public/feedback/overlay.js`: closed shadow-root UI (site CSS cannot touch it). Review mode: hover highlight, click to leave a note (replace/add/remove/correct), replacement text, image attachments, numbered pins, debounced autosave with revision check, edit/delete until submit, submit-with-confirmation, locked view afterwards. Hebrew RTL / English LTR from the page, desktop and mobile (bottom sheet). Text is written only with `textContent`. Site clicks, links and forms are blocked while review mode is on.
- Element identity: `data-pl-id` when the site declares one, else fingerprint (section anchor + tag + ordinal + text/image hash); notes whose element is gone are listed as "not found on this page".
- **Review sessions** (`src/review-session.ts`): a signed-in client mints a 60-minute opaque token for one tenant + one site + one registered site origin (`allowedOrigins`). Only its SHA-256 is stored. It works only on that site's feedback routes (never approval, minting, content, enquiries, other sites/tenants), only from its own browser Origin, and its authority is re-read from the member record on every call (disabled / removed = dead). CORS on the feedback routes allows only the site's registered origins.
- Dummy demo: `run-demo.ps1` prints `REVIEW DEMO ... http://127.0.0.1:8788/review/#pl-review=...` (seeded round 1 for dummy tenant tA).
- Not done yet: SRI hash for the loaded script, purge of expired `reviewSessions`, direct-to-bucket upload needs the client site's CSP to allow `storage.googleapis.com`, a real-device check, and the admin dashboard (phase 4).

## Phase 4: dashboard, notification, documented approval (done, emulator + dummy data only)

- **Staff dashboard** (`portal/public/feedback-ui.js`, shown in the Portal under the content editor): `GET /api/feedback/overview` lists every site the staff member may administer (each tenant goes through `authorize`), most urgent first: waiting for PageLoom, awaiting approval, client working, awaiting next round, approved. Detail view per site: each request with page, element id/tag, text snapshot, comment, replacement text, attachment thumbnails, status + team note (out of scope needs a note), "complete round" (refused while requests are unresolved), "open next round", JSON export.
- **Client view**: round status, "open feedback mode on the site" (mints the review session for the site's first registered origin and opens the site), final approval with the exact statement and a confirm box, export. Approval is allowed once the latest round is completed (after round 1 or 2).
- **Notification**: submitting a round emits one structured log line `{"severity":"NOTICE","event":"feedback.round_submitted",tenantId,siteId,round,items,at}` via a replaceable notifier (`setFeedbackNotifier`); a failing notifier never fails the submit. Wiring a log-based alert to the existing email channel is a cloud change and needs separate approval; an email provider is a later decision.
- **Documented approval**: `GET .../feedback/export` returns `pageloom-feedback-record/1`: every round and item (location, text, attachments by id + scan status, staff handling) plus the approval (who, role, when, statement text he/en, digest). Hashes are recomputed on export: `itemsUnchanged` per round, `digestValid` and `roundsUnchangedSinceApproval` for the approval, so edits behind the API's back are detected. Not a legally qualified e-signature: get a legal review before relying on it contractually.
- **Email notification (decided 2026-12-13, prepared, NOT applied):** staff-only alerts through the existing Cloud Monitoring email channel. The Portal writes two structured log lines: `feedback.round_submitted` (tenantId, siteId, round, items, at) and `feedback.approved` (tenantId, siteId, rounds, at; no names, emails or digests). `scripts/ops/feedback-alerts.sh` creates one log-based alert policy for each (dry run by default; `--execute --channel projects/<project>/notificationChannels/<id>`; `--remove` undoes it; idempotent; tested against a stub gcloud in `scripts/backup-verification/sec-feedback-alerts.test.mjs`). Applying it is a production monitoring change and needs its own approval. Client emails are not planned for the pilot.
- Not done yet: per-item attachment download in the export (ids only), a "reopen" path, a real-device check, phase 5 (isolated demo package with dummy data and hand-over notes).

## Platform independence

The module is platform-independent by design: plain-JavaScript client (one script tag plus a registered origin), a Node backend that was run and tested on the Firebase emulators without Base44, and a JSON record export. The remaining lock-in (direct Firebase Admin SDK use) and what is not yet verified are recorded in [`docs/PLATFORM-INDEPENDENCE.md`](../PLATFORM-INDEPENDENCE.md) section 4.
