# Owner decisions and approval queue (single source, 2026-12-14)

Everything the owner must decide or approve is here and nowhere else; other documents point to this file. Each approval below still needs its own fresh message containing the exact phrase (root `CLAUDE.md`). Phrases are final (confirmed 2026-12-14). Costs are estimates from `PRODUCTION-COST-ESTIMATE.md` (approved ceiling 35 NIS per month; VAT 18 percent on top where it applies). Nothing here has been executed.

## A. Pre-flight findings (read-only, 2026-12-14; please read before approving anything)

**A1. The Portal domain and the Feedback code are already live in production, and I cannot attribute either to an authorization I know of.**

| Evidence (read-only) | Result |
|---|---|
| Hosting custom domain `portal.pageloom.co.il` | Created 2026-12-12 23:16 UTC; host and ownership active; certificate from Let's Encrypt, valid to 2027-03-13; HSTS on; http redirects to https |
| DNS | CNAME to the production Hosting site (a record that did not exist when the cloud plan checked on 2026-12-13); DNS is at the registrar's DNS service, outside any log I can read |
| Hosting releases | One release only (2026-12-12 20:07 UTC, by the owner account) |
| Cloud Run `portal-api` | Revision 00003 created **2026-12-14 21:00 UTC** (builds at 20:55 and 20:56 UTC), serving 100 percent of traffic. The audit log shows the owner account's gcloud credentials with a user agent that identifies a Claude Code session |
| What the live Portal serves | The approval statement version 2, the terms card and the separate publish step (the code merged in PR 107), the review loader; **not** the enquiry delete screen or account tools (PR 109) |
| Who holds the project | Only the owner account is a human owner; no other human principal exists on the project |

**D0 CONFIRMED by the owner (2026-12-14, in chat): the owner authorized the 2026-12-14 production deployment in another Claude Code session working on the Feedback and revision-round system.** Recorded; no containment needed. That session left no branch or PR in the repository, so its record of what exactly was deployed lives in that session; this document relies on the audit evidence below. Who added the Hosting domain on 2026-12-12 is still not shown by the logs (assumed the same owner-authorized work, not proven).

What this does and does not prove: a Claude Code session on your machine, using your signed-in Google account, built and deployed revision 00003. It was not this session. The Hosting domain creation is not in the audit log, so who added it is **not confirmed**; the only possible actors are you, or a session using your credentials. I changed nothing and did not roll back (no clients or real data exist in the project, and the change is additive). Queue item 1 is done; item 3 is done for the approval v2, terms and publish screens and still needed for the PR 109 tools.

**A2. HTTPS and origins.** The portal origin is `https://portal.pageloom.co.il` (valid). `ramona.pageloom.co.il` points to the site builder's host and serves the live DEAR RA·MONA site, so it is the exact **live** origin. Origins are registered exactly (HTTPS, no path, no wildcard), one per environment.

**A3. Recommended staging-first review configuration (single recommendation).** Run the first client review on a **draft preview of the site, not on the live address**:
1. Add the loader tag only in a Base44 draft checkpoint that is never published until you authorize it (queue item 8).
2. Register as the tenant's allowed origin the draft preview origin that the site builder gives for that checkpoint (you read it from the editor; I will not guess it). Rounds, approval and the publish authorization all work from that origin.
3. Register `https://ramona.pageloom.co.il` as an **additional** origin only when you authorize the live publish (item 9). Staging verification proves the flow; live-origin registration is a separate, later, small tenant update.
This keeps the live site untouched until the publish authorization. Open question for you: whether a separate staging copy of the site exists or the editor's draft preview is enough (D6).

**A4. B4 backup readiness.** The live pilot site's private repo exists with a 2026-12-10 snapshot (150 files, restore instructions included); both workflows are present but manually disabled; the secret `BASE44_READONLY_TOKEN` already exists by name, but its scope (read-only, one app) cannot be verified without using it and the last successful run is four days old. Missing: your confirmation that the token is read-only and one-app, and the approval to enable (item 7). No new credential or private-storage step is needed for this app because it is a site, not a record store. **Token check (value never read):** the secret was created 2026-12-10 12:58 UTC and never changed; the run after it succeeded, so it can read this app. Its scope (read-only, single app) cannot be proven from GitHub or from outside the platform; only the token list in the platform's account settings shows it. Owner step before item 7: open that list and confirm one token, one app, read-only (or replace it with such a token via `gh secret set`, which I will not run).

## B. Decisions (only the owner can make these; none needs a phrase)

| # | Decision | My recommendation | Needed before launch |
|---|---|---|---|
| D0 | Authorization of the 2026-12-14 21:00 UTC deployment | **Answered 2026-12-14: authorized by the owner in another session** | Closed |
| D1 | Enquiry retention | 12 months after the last handling activity (proposed default; deletion is owner-run, dry run first) | Before the first real enquiry is stored; the period goes in the privacy notice |
| D2 | Approval evidence retention | 7 years, subject to applicable legal requirements and documented business necessity (proposed) | Before first approval |
| D3 | Keep the form's consent tick | Keep it (unchanged until you approve something else) | No |
| D4 | Controller details for the privacy notice (business name, contact email) and publish draft 08 | Fill in and approve once; the client business is likely the controller and PageLoom the technical operator, which an agreement should say (not legally confirmed) | Before the first public form goes live |
| D5 | Sign-in persistence and approver second factor | Keep current behavior (sign-in does not survive a refresh; approvers use password only) | No |
| D6 | Where Ramona's reviews run (live address or staging copy) and the exact origin(s) | Staging copy first if one exists, so the live site is not touched until publish | Yes (for the first client step) |
| D7 | Backups: which apps get a schedule, private storage for entity exports, one read-only token per app | B4, B2, B3, B5 in that order; B6 and B7 later | B4 yes; others recommended |
| D8 | B8 (copy) and the vault, lien and history-rewrite items | Leave B8 alone until you confirm it is not needed; the others are not launch blockers | No |

## C. Approvals, in order

| # | Exact phrase | What happens | Why | Cost | Risk and rollback | Mandatory before launch |
|---|---|---|---|---|---|---|
| 1 | *(no phrase needed if A1 is confirmed)* P8 is already in place; the site origin is registered later in item 6 | Nothing further for the portal address | Already live | 0 | Remove the DNS record and the Hosting domain | Done pending D0 |
| 2 | `APPROVE PORTAL PROD: EMAIL TEMPLATES` | Hebrew invitation, reset, verification and second-factor emails; one live reset-email check to the owner | Default templates are English. TRIED 2026-12-14: Google blocks template edits for this project ("currently unavailable, contact Firebase Support"); nothing changed. Needs a Firebase Support request first (draft: docs/client-portal/FIREBASE-SUPPORT-REQUEST-TEMPLATES.md; the web form returned a submit error twice, so the owner sends it) | 0 | Restore default templates | Yes (client-facing) |
| 3 | `APPROVE PORTAL PROD DEPLOY: FEEDBACK RELEASE (BUILD + API + HOSTING)` **DONE 2026-12-14 (revision portal-api-00004-smm, commit d9ebb07; see plan section 33)**  (build from the integrated branch `feat/client-panel-20261203`, which contains the deployed owner screen, never from main alone; run `node portal/scripts/predeploy-check.mjs` first; the part already live is described in A1; this phrase is still required for the remaining delta, the enquiry and account tools from PR 109, which is optional for the first review round) | Builds and deploys the API and Hosting together: Feedback module, approval and separate publish authorization, enquiry handled flag and staff delete, subject export, owner-run retention, client account disable and erase | Production still runs the older build | About 2 to 3 NIS per month total for the Portal (up to about 7 in a busy month) | Traffic back to the previous Cloud Run revision and previous Hosting release; records are additive | Yes |
| 4 | `APPROVE PRODUCTION MONITORING: FEEDBACK ALERTS` **DONE 2026-12-15 (both policies created and verified; see section I)**  | Two log-based alert policies to an existing email channel, after a dry run you see | Staff learn at once when a round is submitted or approved | A few cents per month | `feedback-alerts.sh --remove --execute` | Recommended, not mandatory |
| 5 | `APPROVE PORTAL PROD: FEEDBACK DRY RUN` **DONE 2026-12-15: E5 13/13, E4 9/9, E6 9/9 (new Feedback/enquiry/restore live check), cleaned and verified; see plan section 35**  | Full flow with a dummy client in production, then cleanup verified read-only | Proves the release end to end before a real client | Under 1 NIS, one time | Cleanup verified (zero objects, only owner records left) | Yes |
| 6 | `APPROVE PORTAL PROD: P9 FIRST CLIENT (name=<client name>)` | Creates the tenant and site, registers the exact origin(s) from D6, invites the client, owner designates the approver | First real client | Under 1 NIS per month | Disable tenant and members; export kept privately | Yes |
| 7 | `APPROVE BACKUP: ENABLE DAILY SCHEDULE (app=B4)` | Owner sets one read-only token for the live pilot site's backup repo; daily and freshness workflows enabled; refreshed backup before any change | A verified backup must exist before the site is touched | 0 (GitHub Free allowance) | Disable the workflow | Yes |
| 8 | `APPROVE BASE44 CHANGE: LOADER TAG, CHECKPOINT ONLY (site=ramona)` | Adds the one-line loader tag in a checkpoint and checks it on a staging copy | Enables review on the site | 0 | Revert the checkpoint (the tag is inert without a review link) | Yes |
| 9 | `APPROVE BASE44 PUBLISH: ramona` | Publishes the tagged version (a production change) | Makes the loader live | 0 | Previous checkpoint | Yes if reviews run on the live address |
| 10 | `APPROVE FEEDBACK: OPEN ROUND 1 (site=ramona)` | Opens round 1 using the published checkpoint id as the version | Starts the client's two review rounds | 0 | none needed | Yes (or included in 6) |
| 11 | `APPROVE BACKUP: ENABLE DAILY SCHEDULE (app=<label>)` | Same as 7 for B2, B3, B5, then B6, B7; for B2 and B3 also the first entity export (see `scripts/entity-export/README.md`) | Client records are not covered by a source backup | 0 | Disable the workflow | Recommended before holding more client records |

Removed as obsolete or duplicate: the external legal-review item (deferred by the owner), the separate "retention schedule" item (run by hand; scheduling is not requested), and separate lists in other documents.

## D. Expected monthly operating cost
About 2 to 3 NIS (Portal, idle) rising to about 3 to 7 NIS with the pilot client; alerts add cents; backups and domain cost nothing on current usage; the old pilot project costs about 1.7 NIS if left running. Ceiling 35 NIS; budget alerts exist. Not measured: confirm against the first invoice.

## E. Shortest safe path to the first client
Answer D0, then decide D1, D2, D4 and D6; send approvals 2, 3, 5 (and 4); set up the B4 backup (7); then 6, 8, 9 (only if D6 needs the live address) and 10. Real-device and accessibility checks (`ACTIVATION-PLAN.md` section 10) run during step 5.

## F. Owner checklist (everything only you can do, in one place)
1. **B4 token (dependency, already investigated):** in the platform account settings confirm one read-only token limited to the pilot app, or set a new one yourself (`gh secret set BASE44_READONLY_TOKEN --repo <org>/<repo>`).
2. **Backup state found 2026-12-14 (read-only):** all 8 backup repos are private and hold a 2026-12-10 snapshot with a manifest. Only B1 has active workflows and a token. B4 has workflows (disabled) and a token. The other six have **no workflows and no token**; B8 stays unchanged. For B2, B3, B5, B6, B7 the owner needs: one read-only one-app token each (owner-created), the `onboard.sh` kit refresh, then the matching `APPROVE BACKUP: ENABLE DAILY SCHEDULE (app=<label>)` phrase. B2 and B3 also need one passphrase each in your password manager and a private place for the encrypted entity export (`scripts/entity-export/README.md`); the first real export is yours to run, I do not read client records. Order: B4, B2, B3, B5, B6, B7. Cost 0.
3. **Draft preview test:** open the Ramona draft preview in a private window while signed out and tell me whether it loads (see `ONBOARDING-CHECKLIST.md` C).
4. **Identity and contact checklist:** `legal-drafts/09-privacy-notice-template-and-identity-checklist.md`, six items.
5. **Decisions:** D1, D2 (proposed defaults, not statutory), D4, D6.
6. **Real-device test:** a person with an iPhone, an Android phone and a screen reader runs the section 10 checklist once, before the first client.
7. **Email sender name and reply-to** for the Hebrew templates.

## G. Update 2026-12-15 (supersedes earlier lines where they differ)
- **Production is now revision `portal-api-00004-smm`** (the other session's Feedback release from its integrated branch; see its plan section 33). Item 3 is done. Its source exists only on a local branch (MASTER-STATUS R7); I messaged that session. **Do not deploy from main alone until that branch is merged.**
- **Item 2 (email templates):** Google blocks template edits for this project; a Firebase Support request is needed first. **Item 5 (dry run):** blocked on how a dummy client signs in.
- **D6 answered by evidence:** the editor preview is not usable by an outside client. Recommended: a staging copy of the pilot site (`ONBOARDING-CHECKLIST.md` C). New approval, needed before the loader tag: `APPROVE BASE44 STAGING COPY: CREATE AND PUBLISH (site=ramona)` creates a separate copy app in the workspace and publishes it at its own address; the live site and the live app are not changed; rollback is deleting the copy; cost: unknown, depends on the workspace plan (check the plan's app allowance first). Then register that copy's exact origin in approval 6.
- **Backup kits:** `scripts/backup-onboard/onboard.sh` now has a DRY_RUN mode and a CI self-test with dummy ids (`onboard.test.mjs`, wired into `test:backup-tooling`).

## H. Update 2026-12-15 (second)
- **H1 Dummy-client dry run: recommended sign-in method.** The owner creates the dummy client in the owner screen (new-client form, a dummy name and a mailbox only you control), opens the one-time invite link and sets the password personally; the assistant never types passwords and no IAM change is needed. The assistant then verifies server-side records read-only and removes the dummy tenant afterwards. This keeps second-factor settings, permissions and tenant isolation untouched. The alternative (a temporary service account with token-creator permission) needs an IAM change and its own approval; not recommended. Test sequence: invite, sign in, open round 1 with a note and an attachment, submit, staff resolves, round 2, approve (approver tick), publish authorization, enquiry handled and delete, account disable and erase, cleanup, read-only check of zero leftovers. Covers the browser click-test (R12). Approval phrase: `APPROVE PORTAL PROD: FEEDBACK DRY RUN`.
- **H2 Feedback alerts, exact sequence (nothing run):** the existing channel is the one email channel "PageLoom portal alerts" (enabled). 1) dry run: `bash scripts/ops/feedback-alerts.sh --project pageloom-portal-prod --channel <that channel's resource name>` (the script lists channels when `--channel` is omitted); 2) after `APPROVE PRODUCTION MONITORING: FEEDBACK ALERTS`: the same command plus `--execute`; 3) undo: `--remove --execute`. No Feedback events exist in the logs yet, so the first real round proves the alert.
- **H3 Email templates:** project facts for the Firebase Support request re-verified (billing enabled; project number as in the draft). Owner submits it from the owner Google account; I do not.
- **H4 Live site facts:** the pilot's published app has two exact origins: its custom address and its builder-platform address. Register only the origin(s) where review runs (the staging copy's address if option (a)).

## I. Feedback alerts: dry run done, ready (2026-12-15)

- **Dry run (read only, nothing changed):** `scripts/ops/feedback-alerts.sh --project pageloom-portal-prod --channel projects/pageloom-portal-prod/notificationChannels/3985312168282219611` printed the two policies it would create: "PageLoom Feedback - round submitted" (log filter `jsonPayload.event="feedback.round_submitted"`) and "PageLoom Feedback - final approval" (`feedback.approved`), each with a 5 minute rate limit, auto close 30 minutes, to the channel below. Neither policy exists yet.
- **Channel verified (read only):** `PageLoom portal alerts`, type email, enabled; it is the channel of the five existing alert policies, so no new channel or resource is created.
- **The Portal really writes both log lines in production:** both events were logged during the 2026-12-15 dry run (about 22:16 and 22:17 UTC), so the alerts will match real traffic.
- **To execute:** the owner writes `APPROVE PRODUCTION MONITORING: FEEDBACK ALERTS` in a message; then the same command with `--execute`, then a read-only post-check that both policies exist and are enabled. Undo: `--remove --execute`. Cost: a few cents per month.
- **Windows note:** run the script in Git Bash with `CLOUDSDK_PYTHON` set to gcloud's bundled Python (`google-cloud-sdk/platform/bundledpython/python.exe`) and the SDK `bin` folder on PATH; the system has no other Python.
- **Executed 2026-12-15** under `APPROVE PRODUCTION MONITORING: FEEDBACK ALERTS`: created "PageLoom Feedback - round submitted" (alertPolicies/16370631906745578081) and "PageLoom Feedback - final approval" (alertPolicies/3062446099376568227). Read-only post-check: both enabled, both on the single existing channel `PageLoom portal alerts`; 7 policies in total (5 older + 2 new), no duplicates, still exactly one notification channel. No deploy. Undo: `--remove --execute`. Not yet observed: a real email from these policies (the first real client round will show it).

## J. Final readiness (2026-12-15)

E3 is done (17/17, cleaned). The consolidated decision table D1-D8 with recommendations, the device-test list and the first-client checklist are in `docs/client-portal/FINAL-READINESS-HE.md`. Nothing new needs approval from this round.

## K. Next owner actions after the final completion round (2026-12-15)

1. Push/PR of `fix/enquiries-card-nesting-20261215` (docs, two UI fixes, LF attributes) and merge.
2. DONE 2026-12-15: UI fixes of PR #125 deployed (API revision portal-api-00005-7d9 plus Hosting; plan section 38).
3. Unchanged: R1 (token scope), R2 (tokens), R5 (Firebase request), R8 (staging approval phrase), D1, D2, D4, D6, device tests, final client approval.

### K. 2026-12-15 verification email
- Check spam/All Mail for mail from the project's Firebase sender; or try the second invitation (other mailbox).
- To get the resend fix live: a new portal-api (Cloud Run) revision is needed, not Hosting (the pages are inside the image). DONE 2026-12-15 (revision 00006). Now: open the sign-up link again, resubmit the form with the same email and password to receive a new verification email. Then resubmit the sign-up form with the same email and password.
- Include 'verification email not delivered' in the Firebase Support request (R5).

### L. Backups round, 2026-12-15
- Done: B2, B3, B5 schedules active and verified (see MASTER-STATUS R2). Not scheduled by owner decision: B6, B7, B8.
- Open for the owner: passphrase and private store for the encrypted record export of B2 and B3 (D7); Base44 two-factor authentication (setup screen opened, the code entry is the owner's step); optional site origin for B2 so public images are included (9 public images skipped: no-site-origin-configured).

### L. 2026-12-16 Feedback fix and pre-launch separation
- DONE 2026-12-16: deployed (revision 00007) and the demo tenant set to prelaunch.

### M. Owner actions after the 2026-12-16 readiness round
1. PR 137 (feedback armed on open, pre-launch phase) is merged and deployed (revision 00007). PR 138 adds the div/span leaf pick, a visible message instead of silent clicks and the browser regression check; it needs one more `APPROVE PRODUCTION DEPLOY: PORTAL API` after it is merged (the overlay is served by the portal-api image).
2. D7: choose the passphrase (password manager) and a private store; then the B2/B3 encrypted export can be run per `scripts/entity-export/README.md` (rehearsed on dummy data).
3. Still yours, unchanged: R5 Firebase request (Hebrew emails, verification mail), Base44 two-factor code, D1, D2, D4, D6, real-device and screen-reader tests, invitation to the client, final client approval.
- Then the client signs in, presses Start review (feedback mode now opens by itself) and the walkthrough can be run.

### N. 2026-12-17 live walkthrough
- To finish the live demo without me needing a client login: reconnect Claude in Chrome (extension signed in to the same account as Claude Desktop) with the browser profile where the demo client is signed in; or run the walkthrough once yourself (Start review now opens with selection already on).
