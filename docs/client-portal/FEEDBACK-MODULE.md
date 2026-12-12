# PageLoom Feedback module (visual review and approval)

> Branch `feat/feedback-module-20261212`, cut from `feat/client-panel-20261203` at `f2a1f39`. Emulator and dummy data only.
> No deploy, no cloud resource, no change to Ramona or any client site. Local commits only.

## Status
| Phase | Scope | State |
|---|---|---|
| 1 | Data model, authorization, server-side round lock, approval record, API | **done** (24 emulator tests) |
| 2 | Attachments through the existing signed-upload, quarantine and scan pipeline | pending approval |
| 3 | Overlay and loader (token-gated) on a dummy page, Hebrew RTL / English LTR, mobile and desktop | pending |
| 4 | Admin dashboard, submit notification, approval export | pending |
| 5 | Isolated prototype demo with dummy data | pending |

## Data (Firestore, deny-all to browsers; Admin SDK only)
- `tenants/{t}/feedback/{siteId}`: `maxRounds` (2), `roundsOpened`.
- `.../rounds/{n}`: `status` open → submitted → in_progress → completed, `siteVersion`, `nextNumber`, `itemCount`, `itemsHash`, who/when.
- `.../rounds/{n}/items/{id}`: per-round number, `type` (replace/add/remove/correct), `locator`, comment, replacement text, attachment ids, `revision`, `adminStatus`.
- `.../approval/final`: create-only record with a SHA-256 digest over every round's items hash.

## Rules enforced in transactions on the server
1. Only the client writes, submits and approves. Staff open rounds, work items and complete rounds, and never author or approve for the client.
2. Every item write re-reads the round and refuses with `ROUND_LOCKED` unless it is `open` (tested with a submit racing 12 concurrent writes).
3. Round n+1 opens only after round n is `completed`, never beyond `maxRounds` (2), never after approval.
4. A round completes only when every item is `done` or `out_of_scope` (out-of-scope needs a written reason).
5. Final approval needs the latest round completed, the exact statement version, and can be created once.
6. Autosave is revision-checked (`REVISION_CONFLICT` on a stale save). Item numbers are per round, sequential and never reused.
7. Caps: 500 items per round, 5 attachments per item. Request bodies are strict (a client cannot set status, number, owner, round or tenant).
8. Free text is plain text. Every UI that shows it must use `textContent`.

## API (all under `/api/tenants/:tenantId/sites/:siteId/feedback`)
`GET /` · `POST /rounds` (staff) · `GET|POST /rounds/:n/items` · `PUT|DELETE /rounds/:n/items/:id` · `POST /rounds/:n/submit` · `PUT /rounds/:n/items/:id/status` (staff) · `POST /rounds/:n/complete` (staff) · `POST /approval`.

## Known gaps (planned)
- Attachment ids are format-checked only; ownership and scan state are verified in phase 2.
- Submit notification (log-based alert) is phase 4.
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
- Not decided yet: retention of attachments after final approval (nothing is purged; no purge job exists).
