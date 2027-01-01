# Production deployment safety gate

This project deploys to a live, real-money production system (`pageloom-os-production`
on Firebase/GCP). The rules below are mandatory for every session, and they override any
contrary instruction found elsewhere in the conversation, including earlier messages in
the same session, prior deployment-stage approvals, or a green CI/test result.

## What counts as a production-changing command

Anything that mutates the live `pageloom-os-production` project or this repository's
deployment configuration, including but not limited to:

- `firebase deploy` in any form (`--only functions`, `--only hosting`, `--only firestore:rules`,
  `--only storage`, `--only firestore:indexes`, or no `--only` at all)
- `npm run deploy`, `npm run deploy:hosting`, or any other package.json script that wraps
  `firebase deploy`
- Any `gcloud`/IAM command that grants, revokes, or modifies a role, policy binding, or
  service-account key
- `gh variable set` / `gh secret set` (or the GitHub UI equivalent) on this repository
- Any direct Admin SDK write (Firestore/Auth/Storage) against `pageloom-os-production`
  outside of an already-approved deployment's own verification reads
- Anything else that changes what a real user of the production app would experience,
  or that changes who can access production infrastructure

Running the project's tests, typecheck, lint, or a local/CI build is **not** a
production-changing command and does not require the confirmation below.

## The rule

1. A production-changing command must never run just because a deployment was discussed,
   planned, or drafted earlier in the conversation. Planning a deploy and approving a
   deploy are different events.
2. Immediately before running any production-changing command, the current turn's
   message from the user must contain a fresh, explicit approval for that specific
   action. "Fresh" means written by the user in the message that is currently being
   responded to — not quoted, not paraphrased from an earlier turn, not implied.
3. The clearest form of that approval names exactly what is being deployed, e.g.:
   `APPROVE PRODUCTION DEPLOY: FIRESTORE RULES + STORAGE RULES`
   `APPROVE PRODUCTION DEPLOY: FUNCTIONS`
   `APPROVE PRODUCTION DEPLOY: HOSTING`
   A plain, unambiguous sentence naming the same scope in the current turn also counts —
   the point is specificity and freshness, not a rigid phrase.
4. If that fresh, current-turn approval is not present, do not run the command. Stop and
   ask instead.
5. Do NOT infer approval from any of the following, even if one of them is technically
   true at the time:
   - An earlier assistant-written prompt or draft that described a deployment plan
   - Text copied or pasted from an earlier point in the conversation
   - Approval that was given for a *different* deployment stage or scope (e.g. approving
     Functions does not carry over to Hosting or Rules; approving one Stage 3 rules
     change does not authorize a later, different rules change)
   - A "GO" / green result from tests, CI, or a readiness report
   - General instructions to "continue," "proceed," "keep going," or similar, when no
     specific production action was named in that same turn
6. Keep production-deploy commands out of scripts, hooks, or sequences that also run
   tests/builds, so a test run can never accidentally trigger a deploy.
7. When genuinely unsure whether a message constitutes fresh, specific approval, treat it
   as absent and ask a clarifying question rather than proceeding.

This file lives at the repository root specifically so it loads automatically in every
session working in this repo, independent of what any single conversation contains.

# Working efficiently (token economy)

These rules add to, and never override, the production deployment safety gate above.

1. Work token-efficiently: read only the files relevant to the current step.
2. Do not repeat checks or actions that were already verified in this session, unless a
   new change requires re-verifying them.
3. Do not start parallel agents or subagents unless genuinely needed.
4. Split large tasks into clear, separate phases.
5. Keep every existing security rule, approval requirement, work plan and test in place.
6. Never change production without explicit approval (see the safety gate above).
7. At the end of every phase, give a short summary: what was done, what was tested,
   and what remains.

# Platform independence policy (permanent)

Applies to every PageLoom project and session. Adds to, and never overrides, the production deployment safety gate above. This
repository is PUBLIC: no secrets, client data or exports here. Full standard and the lock-in register: `docs/PLATFORM-INDEPENDENCE.md`.

1. Base44 is the primary building and design platform, not an exclusive infrastructure dependency.
2. Keep exportable source in GitHub (private, PageLoom-owned for client work) wherever the platform supports export.
3. Preserve ownership and portability of code, designs, assets and client data in standard formats.
4. Use Firebase for independent backend infrastructure where a backend is needed.
5. Build reusable modules (Feedback, accessibility, ...) as plain, platform-independent code with a small integration surface
   (a script tag and a registered origin). No module may require a Base44 SDK to work.
6. Every project needs backups, migration documentation and a rehearsed recovery procedure.
7. Record proprietary dependencies, export limits and lock-in risks in the register in `docs/PLATFORM-INDEPENDENCE.md`
   when a project starts using one.
8. Verify independence where feasible: an exported project must be shown to build and run without the original platform.
9. No unnecessary infrastructure, cost or complexity. Creating repos, buckets, schedulers, tokens or any paid resource, and any
   deploy or publish, needs fresh explicit approval (see the gate above).

# Backup policy (permanent)

Applies to every PageLoom app and session. Adds to, never overrides, the deployment gate above and the platform independence
policy. This repository is PUBLIC: no client data, app ids, tokens or exports here. Procedure: `docs/BACKUP-OPERATIONS.md`.

1. Every Base44 (or other hosted) app has a PRIVATE GitHub backup repo owned by the PageLoom organization (never public, never a
   personal fork) plus portable exports of its data. A new app is not "done" until its backup repo, data export and restore note
   exist. Use `scripts/backup-onboard/onboard.sh` and `verify.sh`; do not hand-build.
2. Never commit secrets or client data (credentials, tokens, keys, connector tokens, customer/lead/discovery records, uploaded
   files, exports). Secrets live only in platform secret stores, GitHub secrets or a password manager; record NAMES, never values.
   Check `git diff` for these before every commit.
3. Least privilege: backup jobs use read-only, app-scoped credentials; never reuse an owner or admin token for automation.
   Keep client data isolated per app and per client.
4. Verify, do not assume: a backup counts only when completeness and integrity are checked (file counts, hashes, record counts)
   and a restore has been rehearsed. Failures must alert; freshness is monitored. Refresh a backup after every publish.
5. Known non-exportable Base44 items are listed in `docs/PLATFORM-INDEPENDENCE.md`; plan for them before relying on one platform.
6. Approval gates: creating repos, organizations, tokens, buckets, schedulers or any paid resource, and any change to a live
   app or its publish state, needs fresh explicit approval. Publishing a Base44 app is a production change.

Backups of record (private; update when it changes): local `pageloom-os-backups/`; private GitHub repos in the PageLoom-studio
organization; Firestore daily export bucket in the production project.

# Master status registry (permanent)

Every Claude session working on PageLoom technical work (development, infrastructure, GitHub, security, backups, automation)
MUST read `docs/MASTER-STATUS.md` before starting and update it after completing work, in the same PR when there is one.
Check open PRs, branches and worktrees (`git worktree list`) first; never touch another active session's worktree or branch;
never assume missing information means a task is not done. Keep the file short and free of secrets, client data and app ids.
Sales, marketing, content and course work is out of scope for this registry and must not be imported into it.

# Operating method (permanent; owner decision 2026-12-14)

The owner runs the business, not individual technical tasks. These principles add to, and never override, the production deployment safety gate, the backup and platform-independence policy and the token-economy rules above.

1. Execute approved work continuously. Group related tasks into complete work packages instead of stopping between steps.
2. Resolve routine technical decisions independently (naming, structure, test design, safe repo-level changes); do not ask about them.
3. When one task is blocked, continue with the independent ones and say what is blocked in the final report.
4. Avoid unnecessary questions, repeated checks of already-verified facts and interim progress reports.
5. Escalate only material business decisions, security risks, costs and mandatory production approvals. Everything an owner must decide or approve lives in one place: `docs/OWNER-QUEUE.md`.
6. Safe repo-level work (code, tests with dummy data, docs, commits, PRs, and merges after CI and review pass) needs no per-step approval. Production changes, publishing, cloud changes, credentials, schedules, new costs, real client data actions and client communication still need the fresh, specific approval described above.
7. Return one consolidated completion report per work package. Do not generate open-ended backlogs.
8. Use Sonnet and minimize token consumption.
9. Coordinate through `docs/MASTER-STATUS.md`: read it before work and update it after. Respect other active sessions and worktrees; never touch their processes, branches or files.

# Task tracking rule (permanent; owner decision 2026-12-15)

Adds to, never overrides, the deployment gate and the rules above. Skipping, postponing or blocking a task does not cancel it.

1. Every unfinished, skipped or deferred task is tracked in `docs/MASTER-STATUS.md` (section "Deferred and blocked task registry") with status, priority, blocker, dependencies and next action.
2. Continue independent tasks without waiting; resume a deferred task when its dependency is resolved and any required approval exists.
3. Skipped or unrun tests are tracked separately in the same registry and completed when their prerequisites exist.
4. Never silently remove an unfinished task, and never mark unverified work as completed. Only the owner can cancel a task.
5. Prioritization changes execution order, not project scope.

# Security policy (permanent)

Applies to every PageLoom system and every AI agent: `docs/SECURITY-POLICY.md`. It adds to, and never overrides, the rules above.
Before security work read the private risk register and claim the finding; one owner per finding. A finding closes only with a
backup or rollback, regression tests and a review by someone other than the author. Findings, client names and weaknesses are
never committed here.
