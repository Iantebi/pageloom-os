# PageLoom master status registry

Single source of truth for **technical** work (development, infrastructure, GitHub, security, backups, automation).
Read it before starting work and update it after finishing (rule in `CLAUDE.md`). Concise on purpose: no secrets, client data,
app ids or client names. Sales, marketing, content and course work is out of scope and is not tracked here.

Last reconciled: 2026-12-13 (main `7a48f9b` plus the reconciliation PR). Status words: DONE, ACTIVE, BLOCKED (needs approval or
a human), OPEN (not started), PARKED.

## Tasks

| ID | Project | Status | Branch / PR | Verified | Blocker / approval | Next action |
|---|---|---|---|---|---|---|
| T1 | Client Portal | DONE | PR 81 merged | CI green; portal suite on main | Deploy needs approval | none until go-live |
| T2 | Feedback module (review, rounds, approval, retention, approvers, alert log lines) | DONE in code | PRs 82, 92, 93, 94, 96 merged | 64 focused and 357 total Portal tests, dummy-data browser pass (he/en, desktop/mobile) | Legal review of approval wording; deploy, origin registration, loader tag, alert script run, retention schedule: each needs its own approval | see `docs/client-portal/FEEDBACK-DEMO-AND-GOLIVE.md` |
| T3 | Platform independence policy | DONE | PR 97 merged; this PR adds onboarding and gaps | docs only | none | keep register current |
| T4 | Backup: Base44 daily source backup, master app | DONE (fixed 2026-12-13) | private repo, direct commit | Run succeeded, freshness check green, 197 text and 18 media files, 0 skipped | none | monitor |
| T5 | Backup: Base44 daily source backup, other apps | OPEN | private repos | See `docs/BACKUP-COVERAGE-PLAN.md`: one app daily, one disabled, six none | Token and schedule per app need approval | owner picks the order (plan proposes live pilot site and the two apps holding client records first) |
| T6 | Backup tooling (Windows fixes, runbook evidence, onboarding kit, operations guide) | DONE | reconciliation PR (from two old local branches) | `npm run test:backup-tooling` | none | merge |
| T7 | Backup vault verification and watchdog option | DONE in code | PR 95 merged | CI green, 66 and 59 tests | Applying vault, lien or watchdog param is a production change: needs approval | none until approved |
| T8 | Firestore restore evidence | DONE | runbook entries of 2026-12-10 | Real restore drill passed; old drill database deleted | none | do not repeat unless the export format changes |
| T9 | Feedback alert policies (prepared script) | BLOCKED | `scripts/ops/feedback-alerts.sh` | Stub tests 7/7; default project is now the Portal project | Needs `APPROVE PRODUCTION MONITORING: FEEDBACK ALERTS` (project and channel named) | wait for approval |
| T10 | Dependabot PRs | DONE | PRs 74-91, 99 and the firebase-tools 15 PR | All merged 2026-12-13/14. firebase-tools 15 needs Java 21 or newer (official release notes, 15.3.1), not JDK 25: verified on the installed JDK 21 with a per-process JAVA_HOME (no system change); portal emulator suite 374 passed, 4 skipped, 1 Windows-only line-ending failure | PRs 84, 85, 86, 89 superseded by one bump | none |
| T11 | Portal dependency advisories | DONE (prod) | firebase-admin 14 PR | Production audit now 0 vulnerabilities (firebase-admin 14.6, @google-cloud/storage 9); portal suite 374 passed, 4 skipped, 1 Windows-only line-ending failure; tsc clean. Dev-only: one high `tar` 7.5.24 inside firebase-tools (tar 8 needs Node 22 and firebase-tools pins tar 7; not shipped) ; re-checked 2026-12-14: 7.5.24 is the latest 7.x, the fix is tar 8 (breaking), so no supported fix exists yet | Deploy of the portal needs approval, as before | none |
| T16 | Delivery SOP, Feedback integration standard, backup coverage plan, activation plan | DONE (docs) | readiness PR | Written from existing evidence; Feedback Start-review button confirmed present; alert script now targets the Portal project by default (was the OS project); scan-secrets Windows line-ending failure fixed; script tests 7/7 | Every activation step needs its own approval (see `docs/ACTIVATION-PLAN.md`) | owner reviews the plan and the legal wording |
| T17 | Legal review package (approval wording, agreement gaps, privacy, retention, public forms) | DONE (prepared, awaiting counsel) | docs PR | Facts checked in code and docs; no agreement or privacy text exists in the repo; one wording mismatch found (publish authorization); drafts for counsel are NOT adopted | Counsel and owner decisions (`docs/LEGAL-REVIEW-PACKAGE.md`); not legal clearance | owner sends the package to counsel |
| T20 | Final verification and compliance gaps: approval v2 and publish screens visually checked (Hebrew RTL and English LTR, mobile and desktop, dummy data, mocked API in a static harness); accessibility fix (labelled sections, checkbox tied to its statement); v1 digest compatibility test; official gov.il pages read; draft 08 privacy notice and form disclosure; retention and deletion plan; backup gaps reconfirmed | DONE (repo level) | verification PR | Feedback, admin and digest tests 37 passed on emulators; checks: one checkbox and one button per step, publish step absent before approval, no overflow at 375px, targets at least 44px | Official guide PDF and accessibility standard sub-pages not read; not legal clearance; enquiries cannot be deleted; only 1 of 8 Base44 apps has a scheduled backup | `docs/ISRAEL-COMPLIANCE-REVIEW.md`, `docs/RETENTION-AND-DELETION-PLAN.md`, `docs/BACKUP-COVERAGE-PLAN.md` | owner decisions: retention periods, tick vs notice line, backup tokens |
| T22 | Final checks: remaining official Israeli pages read where accessible (registration Q&A questions, DPO enforcement policy, accessibility coverage chapters); consent wording pinned to its version label by a test | DONE (repo level) | final-checks PR | consent evidence test 2 of 2 | Amendment 13 PDF, collapsed Q&A answers, accessibility standard level and statement rules, electronic signature law still unread; not legal clearance | `docs/ISRAEL-COMPLIANCE-REVIEW.md` | none new |
| T21 | Operations readiness: enquiry handled flag, staff delete, subject-access export, manual dry-run-first retention tool; client account disable, erasure request and owner-confirmed erase (approval evidence kept, digest valid); encrypted entity-data export tooling with integrity checks and a dummy recovery test; backup limits and costs checked; release runbook, dummy rehearsal and real-device checklists; accessibility and 200 percent text-size check | DONE (repo level) | ops-readiness PR | full portal suite on emulators (JDK 21): 47 files, 387 passed, 4 skipped; entity-export 5 of 5; text-size and contrast checks pass (contrast 6.1 or higher); none of it deployed or run on real data | Nothing acts until the Feedback release is approved; retention periods undecided; B2, B3 export needs the owner to supply records and a private location | `docs/ACTIVATION-PLAN.md` sections 10-11, `docs/RETENTION-AND-DELETION-PLAN.md`, `scripts/entity-export/README.md` | owner decisions below |
| T19 | Final client approval decision (no external legal review): statement v2 (short, approval separate from publishing, PageLoom responsible for own mistakes), separate publish authorization record, site version + revision history + exact text in record, terms card at start, Israeli desk review | DONE (repo level) | approval-v2 PR | Feedback tests incl. new approval/publish test; sources partly unreadable (official gov.il/LOC 403) | Not legal clearance: see `docs/ISRAEL-COMPLIANCE-REVIEW.md` open risks; ships with the Feedback release (needs its approval); `docs/legal-drafts/` stay internal | `docs/ISRAEL-COMPLIANCE-REVIEW.md` | owner reads official texts when ready |
| T18 | Final readiness program (approval screen, request visibility, consent version label, legal drafts, SOP stage 8, recovery table, portal readiness review) | DONE (repo level) | readiness PR | Approval card and request list checked on dummy data: Hebrew mobile and English desktop, text-only rendering, no horizontal overflow, button enables only after the tick; tests: enquiries, dear-template, feedback, independence, scan-secrets 55 passed, 4 skipped; tsc clean | Ships with the Feedback release (needs its approval); legal drafts need counsel; session persistence and approver second factor are owner decisions | `docs/ACTIVATION-PLAN.md` sections 8-9 | owner reviews and decides |
| T12 | Public repo hygiene | OPEN | none | GCP project numbers remain in `portal/live/target.ts`, a test file and git history | Rewriting history needs approval | decide |
| T13 | Client panel: pilot and production cloud (P7 owner and dry run, P8 domain `portal.pageloom.co.il`), owner/admin client list and new-client screen | ACTIVE; owner screen DEPLOYED to prod 2026-12-14 (revision portal-api-00003-chq); branch commits local only (not pushed) | `feat/client-panel-20261203`, own worktree; main merged in 2026-12-14 | Full portal suite 405/405 and tsc clean on the merged tree; live checks E3/E4/E5 passed on prod 2026-12-13 | Push/PR, deploy of the owner screen to prod and real clients need approval | one consolidated deploy approval (see docs/client-portal/PRODUCTION-CLOUD-PLAN.md section 28) |
| T14 | Security hardening | ACTIVE (other session) | own worktree | not checked here | owned by another session | do not touch |
| T15 | Old security-audit branch (dependency hardening, 2026-11-06) | PARKED | `codex/security-audit-remediation-main-20261106`, commit `c5024cf` | Predates 150 main commits | Superseded by dependabot and later fixes; do not merge as is | decide whether to close |

## Branches and worktrees (do not delete without the owner)

Local worktrees exist for many old branches (`security/*`, `ops/iam-*`, `fix/discovery-secret-crlf`, `feat/client-panel-*`,
`ops/vault-verify-*`, deploy and verify scratch trees). Two local-only branches were reconciled on 2026-12-13 and can be removed
once the reconciliation PR is merged: `fix/backup-tooling-windows-gcloud-20261210` and `docs/backup-policy-20261210`.
Everything unique on them is in the reconciliation PR except `c5024cf` (T15).

## Owner decisions and approval queue (consolidated 2026-12-14)

**Decisions only the owner can make**
1. Retention periods: enquiries, approval records, audit log (suggestions in `docs/RETENTION-AND-DELETION-PLAN.md`).
2. Keep the form's consent tick, or replace it with the notice line in draft 08 (the tick stays until decided).
3. Whether a client sign-in should survive a page refresh (currently it does not, by design) and whether approvers need a second factor.
4. The controller details and hosting provider names for the privacy notice, then approval to publish draft 08.
5. Which Base44 apps get a scheduled backup, a private location for entity exports (B2, B3 first), and one read-only token per app (B4 to B7).
6. B8: still needed or not.
7. Vault, lien and watchdog parameter (T7); history rewrite for project numbers (T12).

**Production approval queue, in order (each needs its own fresh message with the exact phrase in `docs/ACTIVATION-PLAN.md` section 2)**
1. `APPROVE PORTAL PROD: P8 DOMAINS (...)`, 2. `APPROVE PORTAL PROD: EMAIL TEMPLATES`, 3. Feedback release (API and Hosting together, now including the enquiry and account tools), 4. `APPROVE PRODUCTION MONITORING: FEEDBACK ALERTS`, 5. `APPROVE PORTAL PROD: FEEDBACK DRY RUN`, 6. `APPROVE PORTAL PROD: P9 FIRST CLIENT (...)`, 7. loader tag (checkpoint only), 8. Base44 publish, 9. open round 1, 10. backup schedules.
The external legal review item was removed: the owner deferred it on 2026-12-14; open risks are in `docs/ISRAEL-COMPLIANCE-REVIEW.md`.

**Client panel (T13), from the client-panel session**: P8 (domain `portal.pageloom.co.il`) is already DONE and the owner screen is deployed (revision portal-api-00003-chq). Still needing the owner: push/PR of `feat/client-panel-20261203` (not pushed), a live isolation re-run (temporary service account), Hebrew Google email templates (manual console step), and the first real client only after her final approval.

**Blocked or waiting (not started)**: everything in the queue above; entity-export activation; B4 to B7 onboarding; retention scheduling.


## Local tooling note

Emulator tests need Java 21 or newer. The default `JAVA_HOME` on the dev machine is JDK 17; a JDK 21 is installed next to it. Use a per-process `JAVA_HOME` (and `PATH`) pointing at the 21 install; do not change the system-wide setting. CI already uses Java 21. firebase-tools 15 prints a warning that version 16 will drop Java below 25: plan a JDK 25 move (portal scripts and CI `setup-java`) before taking firebase-tools 16.

## Update log

- 2026-12-13: Registry created. Backup repo for the master app repaired (config file was missing since the 2026-12-10 repair
  commit; daily runs failed 2026-12-11 to 2026-12-13). PR 95 merged. Two local backup branches reconciled.
- 2026-12-14: PRs 106 to 108 merged (approval screen, statement v2 with separate publish authorization, official-source review, draft notice). Operations readiness work (T21) added enquiry and account management, entity-export tooling and the release runbook.
- 2026-12-14: T13 updated from the client-panel session: custom domain `portal.pageloom.co.il` active with a Let's Encrypt certificate; owner screen (client list, new client, empty state, admin scope) built locally; owner 2FA factor removed in prod so it can be enrolled again (old key was exposed in a screenshot); main merged into the branch with no remaining conflicts.
- 2026-12-14 (later): T13 owner screen deployed to pageloom-portal-prod (Cloud Run revision portal-api-00003-chq, image owner-1 from commit 674bc0d, rollback portal-api-00002-llm). Read-only checks passed. Details in docs/client-portal/PRODUCTION-CLOUD-PLAN.md section 29. Short Hebrew owner guide added (docs/client-portal/OWNER-GUIDE-HE.md).
