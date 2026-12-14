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
| T25 | Continuous execution batch: Hebrew email templates, privacy template and identity checklist, reusable onboarding checklist with production reconciliation and test-evidence map, owner checklist with backup state of all eight repos | DONE (repo level) | batch PR | docs only; read-only checks of repos and alert policies | Owner checklist (OWNER-QUEUE F); staging-preview test; B4 token | `docs/ONBOARDING-CHECKLIST.md` | see queue |
| T24 | Activation pre-flight (read-only): portal domain provenance, HTTPS, B4 readiness, staging-first review recommendation, D1/D2 and controller information | DONE (read-only) | pre-flight PR | **Production already runs Cloud Run revision 00003 (deployed 2026-12-14 21:00 UTC by an unattributed Claude Code session on the owner's credentials) with approval v2, terms and publish screens; portal domain created 2026-12-12, actor unconfirmed** | D0 CONFIRMED authorized by the owner (other session); PR 109 tools not deployed | `docs/OWNER-QUEUE.md` A1-A4 | item 7 (B4 backup) |
| T23 | Business operations package: permanent operating method in `CLAUDE.md`; single owner queue; backup app classification and exact activation commands; proposed retention defaults, log categories and hosting facts; domain finding (portal address already live) | DONE (repo level) | business-ops PR | docs only; DNS and HTTPS read-only checks | Confirm who connected the portal domain; proposed defaults are not authorization to delete or publish | `docs/OWNER-QUEUE.md` | see queue |
| T22 | Final checks: remaining official Israeli pages read where accessible (registration Q&A questions, DPO enforcement policy, accessibility coverage chapters); consent wording pinned to its version label by a test | DONE (repo level) | final-checks PR | consent evidence test 2 of 2 | Amendment 13 PDF, collapsed Q&A answers, accessibility standard level and statement rules, electronic signature law still unread; not legal clearance | `docs/ISRAEL-COMPLIANCE-REVIEW.md` | none new |
| T21 | Operations readiness: enquiry handled flag, staff delete, subject-access export, manual dry-run-first retention tool; client account disable, erasure request and owner-confirmed erase (approval evidence kept, digest valid); encrypted entity-data export tooling with integrity checks and a dummy recovery test; backup limits and costs checked; release runbook, dummy rehearsal and real-device checklists; accessibility and 200 percent text-size check | DONE (repo level) | ops-readiness PR | full portal suite on emulators (JDK 21): 47 files, 387 passed, 4 skipped; entity-export 5 of 5; text-size and contrast checks pass (contrast 6.1 or higher); none of it deployed or run on real data | Nothing acts until the Feedback release is approved; retention periods undecided; B2, B3 export needs the owner to supply records and a private location | `docs/ACTIVATION-PLAN.md` sections 10-11, `docs/RETENTION-AND-DELETION-PLAN.md`, `scripts/entity-export/README.md` | owner decisions below |
| T19 | Final client approval decision (no external legal review): statement v2 (short, approval separate from publishing, PageLoom responsible for own mistakes), separate publish authorization record, site version + revision history + exact text in record, terms card at start, Israeli desk review | DONE (repo level) | approval-v2 PR | Feedback tests incl. new approval/publish test; sources partly unreadable (official gov.il/LOC 403) | Not legal clearance: see `docs/ISRAEL-COMPLIANCE-REVIEW.md` open risks; ships with the Feedback release (needs its approval); `docs/legal-drafts/` stay internal | `docs/ISRAEL-COMPLIANCE-REVIEW.md` | owner reads official texts when ready |
| T18 | Final readiness program (approval screen, request visibility, consent version label, legal drafts, SOP stage 8, recovery table, portal readiness review) | DONE (repo level) | readiness PR | Approval card and request list checked on dummy data: Hebrew mobile and English desktop, text-only rendering, no horizontal overflow, button enables only after the tick; tests: enquiries, dear-template, feedback, independence, scan-secrets 55 passed, 4 skipped; tsc clean | Ships with the Feedback release (needs its approval); legal drafts need counsel; session persistence and approver second factor are owner decisions | `docs/ACTIVATION-PLAN.md` sections 8-9 | owner reviews and decides |
| T12 | Public repo hygiene | OPEN | none | GCP project numbers remain in `portal/live/target.ts`, a test file and git history | Rewriting history needs approval | decide |
| T13 | Client panel | ACTIVE (other session) | `feat/client-panel-20261203`, own worktree | not checked here | owned by another session | do not touch |
| T14 | Security hardening | ACTIVE (other session) | own worktree | not checked here | owned by another session | do not touch |
| T15 | Old security-audit branch (dependency hardening, 2026-11-06) | PARKED | `codex/security-audit-remediation-main-20261106`, commit `c5024cf` | Predates 150 main commits | Superseded by dependabot and later fixes; do not merge as is | decide whether to close |

## Branches and worktrees (do not delete without the owner)

Local worktrees exist for many old branches (`security/*`, `ops/iam-*`, `fix/discovery-secret-crlf`, `feat/client-panel-*`,
`ops/vault-verify-*`, deploy and verify scratch trees). Two local-only branches were reconciled on 2026-12-13 and can be removed
once the reconciliation PR is merged: `fix/backup-tooling-windows-gcloud-20261210` and `docs/backup-policy-20261210`.
Everything unique on them is in the reconciliation PR except `c5024cf` (T15).

## Owner decisions and approval queue

Single source: [`OWNER-QUEUE.md`](OWNER-QUEUE.md) (decisions D1-D8, approvals 1-11 with exact phrases, costs, rollback, mandatory or not). Blocked or waiting: everything in that queue; entity-export activation; B4 to B7 onboarding; retention scheduling.

## Local tooling note

Emulator tests need Java 21 or newer. The default `JAVA_HOME` on the dev machine is JDK 17; a JDK 21 is installed next to it. Use a per-process `JAVA_HOME` (and `PATH`) pointing at the 21 install; do not change the system-wide setting. CI already uses Java 21. firebase-tools 15 prints a warning that version 16 will drop Java below 25: plan a JDK 25 move (portal scripts and CI `setup-java`) before taking firebase-tools 16.

## Update log

- 2026-12-13: Registry created. Backup repo for the master app repaired (config file was missing since the 2026-12-10 repair
  commit; daily runs failed 2026-12-11 to 2026-12-13). PR 95 merged. Two local backup branches reconciled.
- 2026-12-14: PRs 106 to 108 merged (approval screen, statement v2 with separate publish authorization, official-source review, draft notice). Operations readiness work (T21) added enquiry and account management, entity-export tooling and the release runbook.
- 2026-12-14 (late): pre-flight found that production already serves newer Portal code (revision 00003) and the portal custom domain; recorded in OWNER-QUEUE A1. No production change was made by the pre-flight.
- 2026-12-14 (late): D0 confirmed by the owner: the 2026-12-14 production deployment was authorized in another Claude Code session (Feedback and revision-round system). No repo branch from that session exists; reconciliation relies on audit evidence (OWNER-QUEUE A1). Next: B4 backup approval.
- 2026-12-14 (late): reconciled with evidence: production = revision 00003 (approval v2, publish step), five older alerts only (no Feedback alerts), no other-session branches in the repo; B4 token scope is an owner dependency.

## Deferred and blocked task registry (2026-12-15; permanent rule in root CLAUDE.md)

Status values: BLOCKED (waiting on a dependency), READY (needs only its approval), DEFERRED (owner chose later). Nothing here is cancelled.

| ID | Task | Priority | Status | Blocker / dependency | Next action |
|---|---|---|---|---|---|
| R1 | B4 backup schedule | 1 | BLOCKED | Owner confirms token scope (read-only, one app) | Then `APPROVE BACKUP: ENABLE DAILY SCHEDULE (app=B4)` |
| R2 | B2, B3, B5, B6, B7 backup schedules (kits tested with dummy data; repos have no workflows or tokens) | 2 | BLOCKED | One owner-created read-only token each; B2/B3 also passphrase and private store | Kit refresh via `onboard.sh`, then each schedule phrase |
| R3 | B8 | 5 | DEFERRED | Owner decision D8 | none (untouched) |
| R4 | Feedback alerts | 2 | READY | Fresh `APPROVE PRODUCTION MONITORING: FEEDBACK ALERTS` | Dry run, then execute |
| R5 | Hebrew email templates | 3 | BLOCKED | Google blocks template edits for the project; Firebase Support request drafted by the client-panel session | Owner files the request, then `APPROVE PORTAL PROD: EMAIL TEMPLATES` |
| R6 | Production dummy-client dry run | 1 | BLOCKED | Dummy sign-in method decision (client-panel session notes) | Owner decision, then `APPROVE PORTAL PROD: FEEDBACK DRY RUN` |
| R7 | **Deployed source not on main**: revision 00004 was built from the local branch `feat/client-panel-20261203` (no remote) | 1 | BLOCKED | The client-panel session must push and PR it (message sent 2026-12-15) | Merge to main; until then never deploy from main alone |
| R8 | Client review environment for the pilot | 1 | BLOCKED | Owner choice of the staging-copy option (see OWNER-QUEUE G) | Staging copy approval, then loader tag in the copy |
| R9 | First-client tenant, invitation, round 1, publish | 1 | BLOCKED | R5 optional, R6, R8, privacy notice identity details | Per `OWNER-QUEUE.md` order |
| R10 | Real-phone and screen-reader tests | 2 | BLOCKED (skipped test) | A person with devices; none exists in this environment | Run section 10 checklist before the first client |
| R11 | Privacy notice final text, D1, D2, D4 | 2 | BLOCKED | Owner decisions and legal identity details | Fill placeholders, owner approves |
| R12 | Enquiry handled/delete buttons click-test in a browser | 3 | READY (skipped test) | Needs the harness or the dry run | Include in R6 |
| R13 | Unread official sources (Amendment 13 PDF, registration answers, accessibility statement rules, e-signature law) | 3 | DEFERRED (owner deferred external legal review) | none | Document only; never claim legal clearance |
| R14 | Retention run scheduling | 4 | DEFERRED | Not requested; manual, owner-run | none |
| R15 | Vault, lien, history-rewrite items | 4 | DEFERRED | Not launch blockers | none |
