# Owner decisions and approval queue (single source, 2026-12-14)

Everything the owner must decide or approve is here and nowhere else; other documents point to this file. Each approval below still needs its own fresh message containing the exact phrase (root `CLAUDE.md`). Phrases are final (confirmed 2026-12-14). Costs are estimates from `PRODUCTION-COST-ESTIMATE.md` (approved ceiling 35 NIS per month; VAT 18 percent on top where it applies). Nothing here has been executed.

## A. Finding to confirm first (read-only check, 2026-12-14)

`portal.pageloom.co.il` now resolves (CNAME to `pageloom-portal-prod.web.app`) and serves the Portal sign-in page over valid HTTPS. On 2026-12-13 the cloud plan recorded the name as free, so someone connected it since. Please confirm that this was you. If yes, the portal part of P8 is already done and approval 1 below shrinks to confirming nothing else is needed (no phrase required for work already done). If not, tell me and I will treat it as a security question before anything else.

`ramona.pageloom.co.il` is a CNAME to the Base44 host and serves the live DEAR RA·MONA site. It is the right **site origin to register for the live site** (exact, HTTPS, no path). Open question for you (decision D6): whether reviews run on the live address or on a separate staging copy, because the loader tag will only work on an origin that is registered. Register only the origin(s) where review will happen.

## B. Decisions (only the owner can make these; none needs a phrase)

| # | Decision | My recommendation | Needed before launch |
|---|---|---|---|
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
| 1 | `APPROVE PORTAL PROD: P8 DOMAINS (portal=portal.pageloom.co.il, site=ramona.pageloom.co.il)` | Only if section A shows work is still missing: connect the portal address to Hosting and add the site origin to the first tenant's allowed list later | The sign-in address clients will use | 0 (domain and SSL free) | Remove the added DNS records; default address keeps working | Yes (possibly already done) |
| 2 | `APPROVE PORTAL PROD: EMAIL TEMPLATES` | Hebrew invitation, reset, verification and second-factor emails; one live reset-email check to the owner | Default templates are English. TRIED 2026-12-14: Google blocks template edits for this project ("currently unavailable, contact Firebase Support"); nothing changed. Needs a Firebase Support request first | 0 | Restore default templates | Yes (client-facing) |
| 3 | `APPROVE PORTAL PROD DEPLOY: FEEDBACK RELEASE (BUILD + API + HOSTING)` (build from the integrated branch that contains the owner screen; see MASTER-STATUS T13) | Builds and deploys the API and Hosting together: Feedback module, approval and separate publish authorization, enquiry handled flag and staff delete, subject export, owner-run retention, client account disable and erase | Production still runs the older build | About 2 to 3 NIS per month total for the Portal (up to about 7 in a busy month) | Traffic back to the previous Cloud Run revision and previous Hosting release; records are additive | Yes |
| 4 | `APPROVE PRODUCTION MONITORING: FEEDBACK ALERTS` | Two log-based alert policies to an existing email channel, after a dry run you see | Staff learn at once when a round is submitted or approved | A few cents per month | `feedback-alerts.sh --remove --execute` | Recommended, not mandatory |
| 5 | `APPROVE PORTAL PROD: FEEDBACK DRY RUN` | Full flow with a dummy client in production, then cleanup verified read-only | Proves the release end to end before a real client | Under 1 NIS, one time | Cleanup verified (zero objects, only owner records left) | Yes |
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
Confirm section A and decide D1, D2, D4 and D6; send approvals 2, 3, 5 (and 4); set up the B4 backup (7); then 6, 8, 9 (only if D6 needs the live address) and 10. Real-device and accessibility checks (`ACTIVATION-PLAN.md` section 10) run during step 5.
