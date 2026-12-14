# Client onboarding checklist (reusable; first use: the pilot client)

Uses existing systems only (`WEBSITE-DELIVERY-SOP.md`, `ACTIVATION-PLAN.md`, `OWNER-QUEUE.md`). Approvals are the phrases in `OWNER-QUEUE.md`; none is implied by this list. Written 2026-12-14; nothing here was executed.

## A. Production versus repository (reconciled 2026-12-14, read-only)
| Component | Production | Missing release component |
|---|---|---|
| Portal API revision 00003 + Hosting | Approval v2, terms, publish step, review loader live | Enquiry management and account tools (PR 109) need one API + Hosting release (queue item 3) |
| Portal domain and certificate | Live | none |
| Staff alerts for Feedback | **Not present** (five older alerts exist) | Queue item 4 |
| Hebrew email templates | Not applied (English defaults) | Queue item 2; text in `client-portal/HEBREW-EMAIL-TEMPLATES.md` |
| Dummy-client dry run in production | Not recorded in the repository (the other session may have done one; check its report) | Queue item 5 unless that report covers it |
Do not redeploy anything else. Authentication and second-factor settings stay as they are.

## B. Per-client steps (all clients)
1. **Backup first:** private backup repo exists, `verify.sh` passes, daily schedule enabled after approval, a refreshed snapshot taken right before any site change.
2. **Review environment:** loader tag only in an unpublished draft checkpoint; tenant allowed origin = the exact HTTPS origin where the client will open the review.
3. **Invite:** tenant and site created (P9 phrase), client invited, approver designated by the owner.
4. **Rounds:** round 1, team resolves, round 2 (a third is refused by the system).
5. **Final approval** by the designated approver; JSON record exported to private storage.
6. **Separate publish authorization** by the same approver; then the owner's publish approval.
7. **Delivery and handover:** backup refreshed after publish, support route given, attachment retention explained.
8. **Maintenance:** freshness green, domain and certificate valid, retention run by hand when the owner decides.

## C. First client: remaining dependency (do not assume the editor preview works for her)
The builder's editor preview normally needs the owner's sign-in; it may not open for an outside client. Before inviting her, the owner must open the draft preview address in a private window while signed out. If it does not load, use one of: (a) a separate staging copy of the site, (b) review on the live address with the loader tag published first (needs the publish approval and a fresh backup). Register only the origin that passed the signed-out test. Until this is answered, round 1 cannot open (queue D6).

## D. Existing test evidence (not repeated; real-device status stated)
| Area | Evidence |
|---|---|
| Onboarding, tenants | `onboard`, `onboarding-auth`, `e2e-client` tests |
| Tenant isolation | `isolation` test and the foreign-tenant 404 checks in every suite |
| Two rounds, third refused | `feedback.test.ts` ("round 1 completes, round 2 opens, and a third round is never allowed") |
| Attachments | `feedback-attachments`, `feedback-retention` |
| Approval, digest (v1 and v2), approvers, publish authorization | `feedback-admin`, `approval-digest`, `feedback-approvers` |
| Enquiries, accounts | `enquiry-mgmt`, `enquiries`, `members`, `accounts` |
| Consent wording | `consent-evidence` |
| Recovery | restore tests, daily backup runs, entity export tests, restore drill record in `BACKUP-OPERATIONS.md` |
| Mobile and accessibility | **Browser emulation only** (375 px, contrast, tap size, 200 percent text, one control per step). **No real phone or screen-reader test has been done**; it needs a person with devices (`ACTIVATION-PLAN.md` section 10 checklist) |
Full emulator suite last run: 387 passed, 4 skipped. The pre-production dry run (queue item 5) is the next test, in production with dummy data only.

## E. Release and rollback
Use `ACTIVATION-PLAN.md` sections 6 and 10 (roll Cloud Run and Hosting back together; additive records). Alerts: `scripts/ops/feedback-alerts.sh` dry run first, `--remove --execute` to undo.
