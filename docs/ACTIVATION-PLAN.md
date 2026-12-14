# Consolidated activation plan: Client Portal, Feedback and the first client (pilot)

Prepared 2026-12-14 from existing evidence; nothing here was executed. Every action below is a request; **each needs its own fresh, specific approval in the message that asks for it** (root `CLAUDE.md`). **The approval phrases below are final (confirmed by the owner, 2026-12-14).** Use them verbatim, one per message, with the bracketed values filled in; the older ones also appear in `docs/client-portal/PRODUCTION-CLOUD-PLAN.md`.

## 1. Where things stand (verified, not repeated)

- Portal production project: identity, API, scan job, hosting, daily backup job and email alert channel were created and verified live with dummy data through P7 (see PRODUCTION-CLOUD-PLAN sections 19-23). The production Portal currently runs the **older build, without the Feedback module**.
- Feedback module, approvers, retention and alert log lines: merged in the repo, tested locally. Not deployed. Rules need no change (Firestore stays deny-all).
- Dependencies refreshed (production audit 0 vulnerabilities); portal emulator suite 374 passed, 4 skipped.

## 2. Deployment sequence

| Step | Action | Kind | Reversible | Proposed or existing approval phrase |
|---|---|---|---|---|
| 0 | Legal review of the approval wording (section 5) | Human decision | n/a | none needed; tell me the outcome |
| 1 | P8: portal address and SSL (record added by you at the DNS host) | Cloud + DNS | yes | `APPROVE PORTAL PROD: P8 DOMAINS (portal=portal.pageloom.co.il, site=<site address>)` |
| 2 | Hebrew email templates (try via API, else paste in console) and one live reset-email check | Config | yes | `APPROVE PORTAL PROD: EMAIL TEMPLATES` |
| 3 | Feedback release: build images, deploy API and Hosting together as a precaution (the OS project showed that a Hosting rewrite can stay pinned to an older API revision; whether the Portal's rewrite does was not checked) | Deploy | yes (previous revision and release) | `APPROVE PORTAL PROD DEPLOY: FEEDBACK RELEASE (BUILD + API + HOSTING)` |
| 4 | Staff alerts: run `scripts/ops/feedback-alerts.sh --project pageloom-portal-prod --execute --channel <existing email channel>` after a dry run you have seen | Monitoring | yes (`--remove --execute`) | `APPROVE PRODUCTION MONITORING: FEEDBACK ALERTS` (state the project and channel) |
| 5 | Dummy-client rehearsal in production (full Feedback flow, then cleanup verified read-only) | Dummy data | yes | `APPROVE PORTAL PROD: FEEDBACK DRY RUN` |
| 6 | First real tenant: create tenant and site, register the exact site origin, invite the client, owner designates the approver | Client data | partly | `APPROVE PORTAL PROD: P9 FIRST CLIENT (...)` as defined in the cloud plan |
| 7 | Base44: add the loader tag in a **checkpoint**, check it on a staging copy | Site change | yes (revert checkpoint) | `APPROVE BASE44 CHANGE: LOADER TAG, CHECKPOINT ONLY (site=<name>)` |
| 8 | Base44 publish of the tagged version (production change) | Publish | yes (previous checkpoint) | `APPROVE BASE44 PUBLISH: <site name>` |
| 9 | Open round 1 for real with the published checkpoint id as the version reference | Client-facing | n/a | included in step 6 or `APPROVE FEEDBACK: OPEN ROUND 1 (site=<name>)` |
| 10 | Backups: refresh the backup before step 8 and after each publish; daily schedule on the site's repo | GitHub | yes | `APPROVE BACKUP: ENABLE DAILY SCHEDULE (app=<label>)` (see BACKUP-COVERAGE-PLAN) |
| 11 | Retention run: owner runs it by hand monthly (owner-only, dry run by default). Scheduling it needs new code and a Scheduler job | Later | yes | not requested now |

Do not skip the order: 1 and 2 before 6; 3 before 4, 5 and 7; 10 (backup of the site) before 8.

## 3. Security requirements (all already enforced or checked; verify each at the step shown)

- Firestore and Storage closed to browsers; all access through the API with one authorization point; foreign tenants get 404 (check at step 5).
- Review links: 60 minutes, one site, one registered origin, never approve; origin must be exact `https` (step 6).
- Only the owner-designated approver can approve, at most two; nobody designated means nobody can approve (step 6).
- Attachments: images only, 5 MB, quarantine, scan, re-encode; EICAR rejected after the deploy (step 5).
- Owner has MFA; no service-account keys; no new broad roles (step 3 changes no IAM).
- No secrets or client data in the public repo; approval records stored privately.
- Rollback and alerts verified at steps 3 and 4 before a real client is connected.

## 4. Estimated operating costs (estimates, not measured; the approved ceiling is 35 NIS per month)

| Item | Estimate |
|---|---|
| Portal production, idle | about 2 NIS per month (range 0.05 to 3.5) |
| With one to three clients | about 3 NIS per month (up to about 7 NIS in a busy month) |
| Feedback module per tenant | below 1 NIS per month (estimate) |
| Two alert policies | a few cents per month (unverified) |
| Custom domain and SSL on Hosting | no charge |
| Pilot project, if left running | about 1.7 NIS per month |
| Daily Base44 backups (GitHub) | no charge expected on current usage (unverified for the account plan) |
| VAT | 18 percent on top, where it applies |

Sources: `PILOT-COST-ESTIMATE.md`, `PRODUCTION-COST-ESTIMATE.md`. Confirm against the first real invoice; the budget alerts exist.

## 5. Legal approval wording, for human (legal) review

This is documented consent, not a qualified electronic signature. Statement version 2 (short; separates website approval from publishing; states PageLoom's responsibility for its own mistakes; owner decision 2026-12-14, no external legal review) is shown in the Portal. Version 1 records still verify. Publishing is a second, later, create-only authorization (statement version 1 of the publish text). Statement version 2 is shown in the Portal and written into the exported record, so any change creates version 2 and old records keep the wording they were approved under.

Hebrew (as in the product):
> אני מאשר/ת שעברתי על האתר, שכל הבקשות שלי בסבבי התיקונים שנפתחו טופלו או הוכרעו, ושהאתר מאושר בגרסתו הנוכחית. לאחר האישור לא ייפתחו סבבי תיקונים נוספים במסגרת ההסכם.

English (as in the product):
> I confirm that I have reviewed the website, that my requests in the revision rounds that were opened were handled or settled, and that the website is approved in its current version. No further revision rounds will be opened under the agreement after approval.

Questions for the reviewer: (1) Does "under the agreement" match the signed engagement wording, and is a client agreement in place before approval? (2) Is a recorded approval by a named, designated user enough evidence of authority, or should the client confirm the approver in writing? (3) What retention is acceptable for approval records and for client files (current: attachments deleted 12 months after approval or 90 days after last activity if never approved; text, hashes and the approval record kept)? (4) Portal terms of use and privacy policy (open item). (5) Consent wording on the public enquiry form (open item, owner decision).

## 6. Rollback procedure

| Change | Roll back by | Data effect |
|---|---|---|
| Feedback release (step 3) | Shift Cloud Run traffic back to the previous revision and roll Hosting back to the previous release, together | Feedback records are additive; older code ignores them; nothing is deleted |
| Alerts (step 4) | `feedback-alerts.sh --remove --execute` | none |
| Domain (step 1) | Remove the added DNS records; the default address keeps working | none |
| Loader tag (steps 7-8) | Revert the Base44 checkpoint (or remove the one tag; it is inert without a review link) | none; the review stops, the site is unchanged |
| First tenant (step 6) | Disable the tenant and members; export first | Record export kept privately |
| Dry run (step 5) | Cleanup verified read-only (zero objects, only owner records left) | none |
| Backup schedule (step 10) | Disable the workflow | none |

Before any release: take a Portal backup (the daily job plus a manual run) and keep the previous image tag.

## 7. Exact approvals required, in one list

1. Legal review outcome (human).
2. P8 (domain) with the site address.
3. Email templates and a live reset check.
4. Feedback release (build + API + Hosting).
5. Feedback alerts (project, channel).
6. Production dry run with a dummy client.
7. First client tenant (P9) with the exact origin and the approver.
8. Base44 loader tag in a checkpoint; then the Base44 publish.
9. Daily backup schedule for the site (and, separately, for each other app, see BACKUP-COVERAGE-PLAN).
10. Anything not listed: stop and ask.

## 8. Portal readiness review (repo evidence, 2026-12-14)

| Area | State | Gap or decision |
|---|---|---|
| Client authentication | Email and password; password policy 12+ enforced; email-existence hiding on; invite flow tested locally | Real invite and verification email not tested live; Hebrew email templates pending (step 2) |
| Owner and staff permissions | One authorization point with owner, admin and client roles; tests cover every route | none known |
| MFA | Required for owner and staff (TOTP, owner enrolled and verified); clients sign in without a second factor | Decision: whether approvers should also need a second factor |
| Client isolation | 404 for foreign tenants; verified locally and live with dummy data (13/13, 17/17) | Re-run in the production dry run (step 5) |
| Session behavior | Sign-in token is kept in memory only by design; a page refresh signs the user out | Owner decision: keep (safer on shared computers) or allow tab-session persistence |
| Notifications | Staff log lines for round submitted and approved; client email not built; new-enquiry email not built | Alerts need approval (step 4); client email is deferred by decision |
| Error handling | Friendly error banners; transaction conflicts retried; unresolved items explained | none known |
| Mobile and RTL/LTR | Client section, overlay and approval card checked on dummy data (Hebrew mobile, English desktop in this program; earlier browser passes for the overlay) | Real phone, Safari and Firefox not checked |
| Consent evidence | Public form now stores the consent wording version label with each enquiry | Wording itself unchanged; privacy-notice link on forms needs an approved notice |
| Client visibility of requests | The client section now lists each request with its status and any team note | none |

## 9. Final approval queue (collected; each item still needs its own fresh approval message)

Order of use: legal review outcome; then steps 1 to 10 of section 2 with the phrases fixed in PR 104. Added by this program, no new production approvals: the improved approval screen, the request list and the consent-version label ship inside step 3 (the Feedback release) and are covered by its approval.

## 10. Items outside this plan that remain open

Portal terms and privacy text; session not persisting on refresh (decision); new-enquiry notification and spam protection for the public form; retention-run scheduling; CI template copy to `.github/workflows` (manual); `firebase-tools` 16 needs Java 25 (planning note in MASTER-STATUS).
