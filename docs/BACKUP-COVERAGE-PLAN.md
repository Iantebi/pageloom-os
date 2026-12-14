# Base44 backup coverage and onboarding plan

Status as verified on 2026-12-14 (read-only inspection of the private backup repos). Generic on purpose: apps are labelled B1-B8 by role; the private inventory maps labels to apps. No credentials were created and no schedule was enabled for this plan. Procedure: [BACKUP-OPERATIONS.md](BACKUP-OPERATIONS.md).

## Verified coverage

| Label | Role (confirm in the private inventory) | Source snapshot | Daily workflow | Last result | Entity data export |
|---|---|---|---|---|---|
| B1 | Internal master app | yes (2026-12-10) | **running** | success 2026-12-13 after the config fix; freshness green | partly (lead-form Sheets backup, per earlier work); not uniform |
| B2 | Client discovery app (holds client records) | yes | none | n/a | **no** |
| B3 | Client onboarding app (holds client records) | yes | none | n/a | **no** |
| B4 | Live pilot client site | yes | present, **manually disabled** | last success 2026-12-10 | n/a (site) |
| B5 | Pilot client panel app | yes | none | n/a | **no** |
| B6 | Client site | yes | none | n/a | n/a |
| B7 | Client site | yes | none | n/a | n/a |
| B8 | Copy or prototype app | yes | none | n/a | n/a |

Snapshots are one-time (2026-12-10). Only B1 is refreshed daily. Source backups contain code and public media only; database records, user files, secrets and connector tokens are not exported (see the register in [PLATFORM-INDEPENDENCE.md](PLATFORM-INDEPENDENCE.md)).

## Prioritized onboarding plan (nothing below has been started)

| Priority | Apps | Why first | Owner actions needed | Claude can prepare |
|---|---|---|---|---|
| 1 | B4 (live pilot site) | The Feedback loader tag will be added to this site; a refreshed backup must exist before any change and after each publish | Read-only, one-app Base44 token set in the repo secret; decision to re-enable the disabled workflows | Verify run, freshness check, restore note |
| 1 | B2, B3 (apps holding client records) | They hold real client records that a source backup does not cover | Token each; decide the entity-data export design (format, private location) | A generic entity-export design (JSON/CSV, private store, record counts) for approval |
| 2 | B5 (pilot client panel) | Pilot dependency | Token | Same kit |
| 2 | B6, B7 (client sites) | Source-only value, low change rate | Token each | Same kit |
| 3 | B8 (copy) | Confirm it is still needed; delete the repo only on the owner's say | Decision | none |

Per app, about 10 minutes: `scripts/backup-onboard/onboard.sh` (repo exists already), owner sets `BASE44_READONLY_TOKEN` in their own terminal, then `verify.sh`; then the daily and freshness workflows are enabled. Never reuse an owner or admin token.

## Reconfirmed 2026-12-14 (read-only check of the eight private backup repos)

Only the master app (B1) has active workflows (daily backup and freshness check), last run succeeded on 2026-12-14. The other seven repos have **no active workflow**; one holds an older manual snapshot (last run 2026-12-10) and six have never run. Nothing changed since the plan above.

**Next actions in priority order (all need owner steps; none started):**
1. B2 and B3 (client records): decide the entity-data export design, then onboard with a read-only token. Highest value, because a source backup does not hold their records.
2. B4 (live pilot site): onboard before the Feedback loader tag is added, then refresh after each publish.
3. B5 (pilot client panel): same kit.
4. B6, B7 (client sites): source-only value.
5. B8 (copy): confirm it is still needed.
6. Independent freshness alert (dead-man's switch) once more than one app is scheduled.

## Application classification (2026-12-14; roles from the register, confirm in the private inventory)

| Label | Status | Essential | Backup state | Next step |
|---|---|---|---|---|
| B1 master app | Active | Yes (business site and lead forms) | Daily, verified | none |
| B2 discovery app | Active, holds client records | Yes | Source snapshot only | Entity export + schedule (queue 11) |
| B3 onboarding app | Active, holds client records | Yes | Source snapshot only | Entity export + schedule (queue 11) |
| B4 live pilot site | Active, first client | Yes, first priority | Snapshot; workflow present but disabled | Token + enable before any change (queue 7) |
| B5 pilot client panel | Active | Yes for the pilot | Source snapshot only | Schedule (queue 11) |
| B6, B7 client sites | Active, low change rate | Yes (client work), source-only value | Source snapshot only | Schedule later |
| B8 copy | Awaiting owner decision | Unknown, probably redundant | Snapshot, never scheduled | Owner decision D8; do nothing meanwhile |

## Exact activation commands (owner runs; nothing here was run)
Per app `<slug>` with its 24-character app id, from the repo root (the private repo `base44-<slug>` already exists; the first command only refreshes the kit in it):
```
bash scripts/backup-onboard/onboard.sh <slug> <app-id> <site-origin-or-empty>
gh secret set BASE44_READONLY_TOKEN --repo PageLoom-studio/base44-<slug>
bash scripts/backup-onboard/verify.sh <slug>
gh workflow enable "Daily Base44 source backup" --repo PageLoom-studio/base44-<slug>
gh workflow enable "Backup freshness check" --repo PageLoom-studio/base44-<slug>
```
The second command prompts for the token (a read-only, one-app token created by the owner in the platform; never an owner or admin token). Run each only after the matching `APPROVE BACKUP: ...` phrase. For B2 and B3 also follow `scripts/entity-export/README.md`.

## Credentials, permissions and costs (consolidated)
One read-only Base44 token per app (owner-created), stored only as a repository secret by name; one passphrase per entity-export set in the owner's password manager; GitHub admin on the organization (already the owner's); private storage for entity archives. Cost: none beyond the GitHub Free allowance (about 800 runner-minutes a month for eight apps against 2,000 published); no cloud resource is needed.

## Entity-data export tooling (built 2026-12-14, dummy-data tests only)

`scripts/entity-export/` packs entity records into an encrypted archive with a manifest of counts and hashes, verifies it, and restores it to plain JSON; see its README for the exact owner activation steps. It closes the **tooling** gap for B2, B3 and B5; the **coverage** gap stays open until the owner supplies the records and a private location and runs the first export.

## Onboarding B4 to B7 (kit ready; owner steps)
For each app: (1) `scripts/backup-onboard/onboard.sh` (repo already exists), (2) the owner sets `BASE44_READONLY_TOKEN` in their own terminal, never an owner or admin token, (3) `verify.sh`, (4) enable the daily and freshness workflows after `APPROVE BACKUP: ENABLE DAILY SCHEDULE (app=<label>)`. Order: B4 before the loader tag is added, then B5, then B6 and B7.

## B8 (copy)
Its repo has never run a backup and its name marks it as a copy. Recommendation: do not onboard it; ask the owner whether the app is still needed, and if not, keep the repo as it is (no deletion without the owner's say). No evidence in this repo shows it holds records that exist nowhere else.

## Limits and costs (checked 2026-12-14)
The GitHub organization is on the Free plan. One daily master run took about 3 minutes, so eight apps are about 800 runner-minutes a month, under GitHub's published free allowance for private repositories (2,000 minutes, from GitHub documentation and not read from the account's billing page). Private-repository count is not a constraint. Entity exports add a few minutes per app. No new paid resource is needed.

## Gaps (documented, not fixed)

1. Entity data has no uniform scheduled export (B2, B3, B5 first).
2. Freshness failures reach the owner only through GitHub failure email; no independent dead-man's-switch (optional free check service needs an approval to create).
3. Six repos have no workflow at all; one is disabled by hand. Enabling any schedule needs approval (CLAUDE.md approval gate).
4. Runner-minute use for eight daily jobs is an estimate (about 1,000 minutes a month) and should fit a free private-repo allowance; not verified against the account's plan.
5. A restore of one backup into a clean folder was rehearsed for the earlier snapshots; each newly enabled app needs its own `verify.sh` run.

## Recovery capabilities (verified evidence versus limits, 2026-12-14)

| Capability | Status | Evidence |
|---|---|---|
| Rebuild a Base44 app from its backup repo (copy, install, build) | Verified for the rehearsed snapshots | Kit `verify.sh`; runbook 2026-12-10 |
| Master app backup stays fresh without help | Verified: scheduled runs and freshness checks succeeded 2026-12-13 and 2026-12-14 | Workflow runs |
| Restore Firestore from a daily export into a clean database | Verified (real drill, old drill database deleted) | Runbook 2026-12-10; not repeated |
| Restore one Portal tenant from a tenant backup (live, dummy data) | Verified | Cloud plan section 21 (E4 9/9) |
| Recover entity records of Base44 apps | **Not available** (no export in place) | Gap above |
| Recover secrets, connector tokens, user passwords, built-in file URLs | **Not possible** from a backup; re-create or re-authorize | Register in PLATFORM-INDEPENDENCE.md |
| Recover media that is not publicly referenced | **Not covered** by the source backup | BACKUP-OPERATIONS.md |
