# PageLoom OS — Disaster Recovery Runbook

Firebase project: `pageloom-os-production`. Two Google accounts hold full, equal Firebase project Owner and PageLoom platform Owner (`platformRole: owner`) status: `pageloom.studio@gmail.com` (the primary business identity — use this for day-to-day CLI/administration) and `iantebi5@gmail.com` (the original personal account, kept active specifically as an emergency fallback — see §8c). This runbook assumes the reader has, or can regain, at least one of the two.

## 1. Laptop lost, stolen, or destroyed

Nothing on the laptop is a single point of failure for the running product:
- **Source code**: fully recoverable from GitHub (`https://github.com/Iantebi/pageloom-os`, branch `main`).
- **Business data**: lives entirely in Firestore/Cloud Storage, not on the laptop.
- **Local-only state that IS lost**: your `firebase login` CLI session and `gcloud` Application Default Credentials — both trivially re-created (see §8).

**Recovery**: get a new computer, follow §2.

## 2. Setting up a new development machine

```bash
git clone https://github.com/Iantebi/pageloom-os.git
cd pageloom-os
npm install
```
Then re-establish credentials — see §8 (Firebase CLI login) and §8b (gcloud ADC), both interactive one-time browser sign-ins with `pageloom.studio@gmail.com` (or `iantebi5@gmail.com` if the primary account is unavailable — see §8c). No secrets need to be manually copied; `functions/.env.pageloom-os-production` and Secret Manager values are pulled by the CLI/emulator once authenticated.

## 3. Corrupted or lost local git repository

The canonical copy is `origin/main` on GitHub, not any local clone.
```bash
rm -rf pageloom-os   # only the LOCAL broken copy — this does not touch GitHub
git clone https://github.com/Iantebi/pageloom-os.git
```
If you have local uncommitted work you need to save first, copy the working directory aside before deleting it, or `git stash` / commit to a throwaway branch and push it before reinstalling.

## 4. Bad production deployment

Firebase Hosting keeps prior releases. To roll back:
```bash
firebase hosting:clone pageloom-os-production:live pageloom-os-production:live --version <previous-version-id>
```
or use the Firebase Console → Hosting → Release history → "Rollback" on the last known-good release. For a bad Cloud Functions deployment (since 2026-11-21 only the two backup functions exist, deployed from `backup-functions/`), redeploy the previous good commit from a clean worktree with the same targeted command: `git worktree add --detach <dir> <previous-good-sha>`, copy the gitignored `backup-functions/.env.pageloom-os-production` into it, then `firebase deploy --only functions:dailyFirestoreBackup,functions:backupFreshnessWatchdog --project pageloom-os-production` from that worktree (see §14 for the verified rollback point). Never `git checkout <old-sha> -- functions`: the retired OS codebase lives in `functions/` on old commits. For a bad Firestore rules deployment, redeploy the previous `firestore.rules` from git the same way — rules changes take effect immediately but the previous version is always recoverable from git history.

## 5. Accidental Firestore deletion

- **Single document/collection accidentally deleted**: recoverable only if Point-in-Time Recovery (PITR) is enabled (see the open decision in §9 — **not yet enabled at the time of writing**) or from the most recent scheduled export (see the restore procedure below). Without either, a client-level accidental delete is **not recoverable** — Firestore rules already block all direct client writes (`allow write: if false` everywhere), so this specific risk is mitigated architecturally: only server-side Cloud Functions code can delete anything, and a grep of `functions/src` for `.delete()` calls should be re-run periodically to confirm no route allows an unscoped/bulk delete without strong authorization.
- **Whole database accidentally deleted**: Firestore delete protection is **enabled** (confirmed 2026-08-29) — deleting the entire `(default)` database now requires first explicitly disabling protection via the Console or `gcloud firestore databases update --delete-protection=DISABLED`, then deleting — a deliberate two-step action, not an accidental one.

**Firestore restore procedure** (works today, does not depend on PITR being enabled): a full daily export already exists in `gs://pageloom-os-production-backups/firestore/{YYYY-MM-DD}/` for every day going back to 2026-08-12 (auto-deleted after 90 days — see §9). To restore:
```bash
# Never restore directly into the live production database - see §10. Restore into a fresh,
# temporary database first, verify the data, then decide how to reconcile it back into production.
gcloud firestore import gs://pageloom-os-production-backups/firestore/<YYYY-MM-DD> \
  --database=<temporary-database-id> \
  --project=pageloom-os-production
```
Google Cloud Console → Firestore → Import/Export offers the same operation without the CLI. A full-database import only restores documents present in that day's export snapshot — any writes made *after* that export ran are not recoverable without PITR (see §9 for that tradeoff), so the more recent the incident is noticed, the more same-day data loss a restore-from-export accepts.

## 6. Corrupted customer content / lost media

- **Website content**: every field change is recorded as an immutable revision (`organizations/{orgId}/websites/{websiteId}/contentRevisions`) before being applied — the existing in-app "Rollback" action in the Website Content Editor restores a prior published snapshot without needing any infrastructure-level restore.
- **Media (Cloud Storage)**: **implemented 2026-08-30.** Object Versioning is enabled on the production media bucket, and a weekly Storage Transfer job copies everything to an isolated backup bucket. Two independent recovery paths now exist for an overwritten/deleted media file — see below.

**Storage backup architecture (implemented 2026-08-30):**

| Item | Value |
|---|---|
| Production media bucket | `pageloom-os-production.firebasestorage.app` (region `europe-west1`) |
| Object Versioning (production bucket) | Enabled |
| Production bucket lifecycle | Delete noncurrent versions after 90 days: `{"isLive": false, "daysSinceNoncurrentTime": 90}` — only ever targets old, superseded versions; a current/live object is never touched by this rule |
| Backup bucket | `pageloom-os-production-media-backups` (location `EU`, Standard class, uniform bucket-level access, public access prevention enforced) — a separate GCP resource, not referenced anywhere in application code, not reachable via `storage.rules`, isolated from the customer-facing app |
| Backup bucket versioning + lifecycle | Same policy as the production bucket: versioning enabled, noncurrent versions deleted after 90 days |
| Transfer mechanism | Google Cloud Storage Transfer Service job `transferJobs/13003081908546702248`, source = production media bucket, sink = backup bucket |
| Transfer schedule | Weekly (`repeatInterval: 604800s`), starting 2026-08-30 at 03:00 UTC |
| Transfer mode | Incremental (`overwriteWhen: DIFFERENT` — only copies new/changed objects); no delete options configured, so the job never deletes from either bucket |
| IAM (Storage Transfer Service agent: `project-386075478217@storage-transfer-service.iam.gserviceaccount.com`, Google-managed, no downloadable key) | Bucket-scoped only, no project-level roles: `roles/storage.objectViewer` + `roles/storage.legacyBucketReader` (read-only) on the production bucket; `roles/storage.objectAdmin` + `roles/storage.legacyBucketReader` (read/write) on the backup bucket. `legacyBucketReader` is required alongside `objectViewer`/`objectAdmin` because those roles alone don't include `storage.buckets.get`, which the Transfer Service needs to resolve each bucket's location. |

**Why the backup bucket uses a versioning-based lifecycle instead of the Firestore backup bucket's simple `age: 90` rule** (§9): the transfer job's `overwriteWhen: DIFFERENT` setting deliberately skips re-writing files that haven't changed, so an unchanged backup copy's `timeCreated` never refreshes even after many weekly runs. An age-based rule would eventually delete that still-current, still-only copy simply because it's old — which is unsafe. Keying deletion off `daysSinceNoncurrentTime` instead means a version is only ever deleted 90 days after it stopped being the current version, which only happens when it's actually superseded by a newer copy.

**Restore procedure**:
- **Same-bucket restore** (object was overwritten in place, e.g. `safeWebsiteMedia()` upload replacing an existing path): restore a prior version directly from the production bucket's own version history — `gsutil cp gs://pageloom-os-production.firebasestorage.app/<path>#<generation> gs://pageloom-os-production.firebasestorage.app/<path>` — or via the Console's "Manage versions" view. This is the fastest path and doesn't touch the backup bucket at all.
- **Object deleted, or production bucket itself compromised**: restore from the backup bucket instead — `gsutil cp gs://pageloom-os-production-media-backups/<path> gs://pageloom-os-production.firebasestorage.app/<path>` (or download via the Storage JSON API `?alt=media` and re-upload). Never overwrite a live production object during a *test* restore — see §10; a real incident restore is the one case this is intentionally written back to production.
- Because the transfer runs weekly, a restore from the backup bucket can lose up to ~7 days of the most recent changes to a given file; a same-bucket version restore (above) has no such gap since Object Versioning captures every change immediately.

**Verification performed 2026-08-30**: ran the transfer job manually (rather than waiting for the weekly schedule) against the 7 existing rehearsal-data objects under `organizations/pageloom/` — result `SUCCESS`, `objectsCopiedToSink: 7`, `bytesCopiedToSink: 6435`, MD5 hashes in the backup bucket verified to match the source exactly. Fetched one file's content directly from the backup bucket (`brand-direction.txt`) to confirm it reads back correctly — a live restore drill, not just a config check. The production bucket's 7 live objects were re-verified byte-for-byte and generation-for-generation identical to their pre-implementation state; nothing in production was modified by this work. No real customer data existed on this bucket at the time (7 rehearsal/test objects only), so no production customer data was involved in this test.

## 7. Lost access to a customer's portal account

Not a data-loss scenario — the customer's project data is untouched. Fix: Owner reissues portal access from `/master/customer` (disable + create a new invitation), which the existing UI already supports.

## 8. Owner/account access recovery

**8a. Re-authenticate the Firebase CLI** (needed after a new machine or an expired session):
```bash
cd pageloom-os
node_modules\.bin\firebase.cmd login
```
Opens a browser for Google sign-in — use `pageloom.studio@gmail.com` (primary). If that account is unavailable, sign in with `iantebi5@gmail.com` instead (see §8c); both hold identical Firebase project Owner access.

**8b. Re-establish gcloud Application Default Credentials** (needed for any Admin SDK script run outside the Functions emulator, and for direct Firestore/Cloud API access):
```bash
gcloud auth application-default login
gcloud auth application-default set-quota-project pageloom-os-production
```

**8c. Lost the primary Owner Google account (`pageloom.studio@gmail.com`)**: no longer a single point of failure — `iantebi5@gmail.com` is a second, independently-provisioned platform Owner account (own Firebase Auth UID, own `platformRole: owner` claim, own active `systemAdministrators` entry, own org membership with full permissions), kept specifically as a break-glass fallback rather than for routine use. If `pageloom.studio@gmail.com` is ever lost, sign in with `iantebi5@gmail.com` instead — no recovery flow needed, it already has full, working Owner access today. Google Account recovery is only needed in the (much less likely) event that *both* accounts are lost simultaneously. If a *third*, rarely-used break-glass account is ever wanted in addition to these two, provision it the same way via `functions/scripts/provision-platform-owner.mjs`.

## 9. Backup inventory, retention, and open decisions

**What's backed up today, where, how often, and for how long:**

| What | Where | Frequency | Retention |
|---|---|---|---|
| Firestore (all data) | `gs://pageloom-os-production-backups/firestore/{date}/` | Daily, `30 2 * * *` agency-timezone via `dailyFirestoreBackup` | 90 days (bucket lifecycle rule, auto-delete; bucket has Object Versioning enabled) |
| Source code + all config (`firestore.rules`, `storage.rules`, `firestore.indexes.json`, `firebase.json`, Functions/web source) | GitHub `origin/main` | Every commit | Indefinite (full git history) |
| Website content | Firestore `contentRevisions` subcollection | Every edit | Indefinite (no pruning implemented) |
| Cloud Storage / customer media | `gs://pageloom-os-production-media-backups/` (mirrors the production bucket's paths) | Weekly, `604800s` interval via Storage Transfer Service job `transferJobs/13003081908546702248` | 90 days after a version becomes noncurrent, on both the production bucket and the backup bucket (Object Versioning enabled on both — see §6) |
| `.env.pageloom-os-production`, Secret Manager values | Not separately backed up — recreated from source if lost | — | — |

**Verified 2026-08-30**: 19 consecutive daily Firestore export folders present with no gaps (2026-08-12 through 2026-08-30), each containing complete, non-empty export data.

**Historical reliability note (2026-08-30 investigation)**: Cloud Scheduler was observed retrying `dailyFirestoreBackup` and `monitorBusinessRisks` far more aggressively than their configured `retryCount:3`, producing misleading error-level log entries even on days the backup had already succeeded. Root-caused and fixed and deployed: `monitorBusinessRisks`, `monitorWorkflowTimeouts`, and `dailyCeoReport` were silently exceeding their default 256MiB memory allocation (all bumped to 512MiB); `dailyFirestoreBackup` now records a duplicate "already exists" retry as `already_completed` instead of throwing a failure. Backup data integrity was never actually at risk — every affected day still has a complete, valid export.

**How failures are detected (implemented 2026-08-30/31)**: 10 Cloud Monitoring alert policies (P1–P10) cover Firestore backup failure, Storage backup failure, Scheduler failure, repeated/sustained Function errors, memory exhaustion, permission/access failures, production 5xx and availability, and a dedicated `backupFreshnessWatchdog` function (runs every 6h) that independently re-verifies Firestore and Storage Transfer backup freshness plus relevant Google Cloud/Firebase Service Health incidents — with its own native dead-man alert if the watchdog itself stops running. All route to a single email channel (`pageloom.studio@gmail.com`); Essential Contacts is configured for both `pageloom.studio@gmail.com` and `iantebi5@gmail.com`. One real bug was found and fixed in the watchdog itself: its Firestore freshness check originally anchored to midnight UTC of the backup folder's date label rather than the actual completion time, causing a false CRITICAL alert on 2026-08-31 (the daily export runs at 23:30 UTC during Israeli DST, ~23.5h before that folder-date's midnight) — fixed to use the real object timestamp instead, verified against production, and covered by a regression test.

**Remaining open decisions**, cost-bearing, requires an explicit owner decision before enabling:
- Firestore **Point-in-Time Recovery: disabled**. Adds ongoing storage cost proportional to write volume (Google bills PITR storage separately from normal document storage). Enabling it would let a restore target any point in the last 1–7 days, not just the most recent daily export.

Firestore **delete protection: enabled** (free, no cost — done). Cloud Storage **Object Versioning + weekly backup for customer media: enabled** (2026-08-30, see §6). GitHub is the verified, working backup for source code (`origin/main` confirmed in sync).

## 10. Restore verification policy

Never run a real restore against production merely to test this runbook. To verify a backup mechanism actually works, restore into a **separate, temporary Firestore database or GCP project**, confirm the data is intact and readable there, then delete the temporary target. Production is only ever the *source* of a verification restore, never the *destination*, outside of a genuine incident.

**Recommended cadence**: perform one verification restore (per §5's restore procedure, into a temporary database) at least quarterly, and immediately after any change to the backup mechanism itself (e.g., the reliability fixes above, or if PITR/Storage versioning is later enabled) — a backup that has never been test-restored is unverified by definition. §13's `restore-drill.mjs` automates this procedure against an explicit non-production target project (it can never target `pageloom-os-production`) and is the recommended way to perform this cadence going forward.

**First verification performed 2026-08-31**: imported the most recent daily export (`firestore/2026-08-30/`) into a temporary, isolated database (`pageloom-restore-drill`, same `eur3` location as production, Native mode) using `databases.create` → `importDocuments` (`inputUriPrefix` = the export's original `outputUriPrefix` folder path, not the metadata filename itself) → read-only verification → `databases.delete`. Result: **487/487 documents imported successfully**; 17 real subcollections found under the restored `organizations/pageloom` document (`customers`, `projects`, `tasks`, `workflowEvents`, etc.) with document counts consistent with known real usage; a sample document read back with all fields intact. Production `(default)` was confirmed unchanged throughout (`updateTime` and delete-protection state untouched), and the temporary database was confirmed deleted afterward via a follow-up 404. This is the first time PageLoom's backups were proven actually recoverable, not merely present.

## 11. Complete PageLoom recovery (worst case: everything is gone)

In order, assuming total loss of the laptop, both Owner accounts, and needing to rebuild from nothing but this GitHub repository and Google Account recovery:
1. Recover access to `pageloom.studio@gmail.com` or `iantebi5@gmail.com` via Google's own account-recovery flow (§8c) — at least one must be regained; there is no recovery path if both are permanently and simultaneously lost, since platform Owner status is keyed to these two Firebase Auth accounts.
2. Set up a new machine (§2): clone the repo, `npm install`, re-authenticate Firebase CLI + gcloud ADC (§8a/§8b).
3. Confirm the production Firebase project (`pageloom-os-production`) itself still exists and is intact — Firestore data, Cloud Storage buckets, and Cloud Functions are Google-side resources independent of any local machine or lost account, so this step should normally be a no-op unless the *project itself* was somehow also destroyed (not covered by this runbook — that scenario requires Google Cloud support).
4. If Firestore data is intact: nothing to restore, proceed to step 5. If Firestore data was lost/corrupted: follow §5's restore procedure from the most recent daily export.
5. Redeploy the backup functions and Rules from the current `main` branch (each as its own approved step per `CLAUDE.md`): `firebase deploy --only functions --project pageloom-os-production` (deploys only `backup-functions/`: `dailyFirestoreBackup` + `backupFreshnessWatchdog`), then `firebase deploy --only firestore:rules,storage --project pageloom-os-production`. The PageLoom OS web app and API were retired (2026-11-19) and must NOT be redeployed; the old `npm run deploy` / `deploy:hosting` scripts were removed for that reason.
6. Verify: sign in as the recovered Owner account, confirm `/master` loads, confirm a real customer portal loads, confirm a support ticket and content edit both work end-to-end before considering recovery complete.

## 12. Coverage matrix (repository-side audit, 2026-09-02)

This section answers, per data category, whether it is covered by a working backup mechanism
today. "Repo-verifiable" means the claim is checkable by reading this repository's source (code,
rules, tests); it is not itself a live production check. See "External verification required"
below for what still needs a human with production access to confirm.

| Data category | Status | Mechanism | Repo-verifiable evidence |
|---|---|---|---|
| **All Firestore data** — organizations, customers, leads/CRM, projects, websites/content, `contentRevisions`, support tickets, notifications, sales/onboarding (leads, calendar events, discovery), approvals, audit records (`auditLogs`, `activity`), configuration (`agentSettings`, `pricingPackages`, `legalDocuments`), and every other collection, present or future | **BACKED UP** | Daily full-database export (`dailyFirestoreBackup`, `30 2 * * *` agency-timezone) | `functions/src/backup.ts` calls the Firestore Admin `:exportDocuments` API with only `outputUriPrefix` set — **no `collectionIds` filter is ever passed**, so the export is unfiltered and covers every collection in the database by construction. This means coverage does not depend on maintaining an enumerated list of "known" collections; a newly-added collection is backed up automatically the next time the export runs, with zero code changes required. |
| Website content edits specifically | **BACKED UP** (two independent paths) | (a) Included in the daily Firestore export above; (b) every edit also creates an immutable `contentRevisions` document, with an in-app "Rollback" action that doesn't require any infrastructure-level restore | `apps/web` Website Content Editor rollback action (§6 above); `contentRevisions` is part of the unfiltered export in (a) |
| Cloud Storage / customer media | **BACKED UP** | Weekly incremental copy (Storage Transfer Service) to an isolated backup bucket, plus Object Versioning on the production bucket itself for same-bucket point-in-time restore | Documented in §6; the transfer job configuration itself lives in GCP, not this repository — see "External verification required" |
| Source code, `firestore.rules`, `storage.rules`, `firestore.indexes.json`, `firebase.json`, Functions/web source | **BACKED UP** | Full git history on `origin/main` | Inherent to using GitHub as the canonical source; every commit is a recovery point |
| `.env.pageloom-os-production` values, Secret Manager secrets | **NOT BACKED UP** (deliberate) | None — recreated from source/`.env.example` structure and re-entering each secret value | `docs/disaster-recovery-runbook.md` §9 documents this as an intentional decision, not an oversight: exporting live secret *values* into a backup artifact would create a second place they could leak from. If this tradeoff is ever revisited, it needs Isaac's explicit sign-off before implementing, since it changes the secret-handling security model. |
| Backup *mechanism* health (schedule ran, freshness, retries, memory/timeouts, isolation from the live app) | **BACKED UP** (by test coverage, not data) | `functions/src/backup.ts`, `functions/src/watchdog.ts`, `functions/src/watchdog-policy.ts` and their test files | `backup.test.ts`, `watchdog.test.ts`, `watchdog-policy.test.ts`, `index.test.ts` — see the "SAFE fixes made in this audit" note below for the one real gap found and fixed (GCS list pagination) |
| GCS backup bucket lifecycle rule (90-day auto-delete), Firestore delete protection, Storage Transfer job existence/IAM, Cloud Monitoring alert policies P1–P10, PITR status | **EXTERNAL VERIFICATION REQUIRED** | GCP-side configuration, not expressed as code in this repository | These are asserted as facts in §6/§9 with specific verification dates (2026-08-29 through 2026-08-31); they cannot be re-confirmed by reading source code alone. Re-verifying them requires live, read-only GCP/Firebase Console or `gcloud`/`gsutil` access — out of scope for this repository-only audit per the issue's safety boundary. Recommended cadence: re-confirm at the same time as the next quarterly restore drill (§10). |
| Whether the daily/weekly runs have kept succeeding continuously since the last dated verification (2026-08-31) through today | **EXTERNAL VERIFICATION REQUIRED** | Cloud Scheduler / Cloud Logging history | Same reasoning as above — this is live operational state, not something derivable from the repository. |

**SAFE fix made in this audit (2026-09-02):** `checkFirestoreFreshness` and `checkStorageFreshness`
in `functions/src/watchdog.ts` previously read only the first page of their GCS/Storage-Transfer
list responses, with no `nextPageToken` handling — and the Firestore listing's `fields` parameter
explicitly excluded `nextPageToken` from the response, so a full page couldn't even be detected.
Ninety days of daily Firestore exports (each writing several objects — a metadata file plus
per-collection shards) can plausibly exceed a single list page long before the 90-day retention
window is reached. Since GCS lists objects alphabetically and export paths are
`firestore/YYYY-MM-DD/...`, a truncated first page silently reads the OLDEST objects, not the
newest — meaning the watchdog could permanently stop seeing the actual latest backup once the
bucket grew past one page, risking a false "stale" alert or, worse, never detecting a real staleness
again. Fixed with a shared, capped pagination helper (`collectAllPages` in
`functions/src/watchdog-policy.ts`, capped at `MAX_PAGINATION_PAGES` to bound worst-case
memory/time) used by both checks; behavior is covered by `watchdog-policy.test.ts`'s
`collectAllPages` suite and `watchdog.test.ts`. This was found by code inspection, not a live
incident — no evidence exists (or was sought) that this has actually caused a missed alert in
production.

## 13. Repository-side backup verification and restore-drill tooling

Implemented 2026-09-06, tracked by issue #40. `scripts/backup-verification/` (see its own
[README](../scripts/backup-verification/README.md) for the full file map) provides:

- Three **read-only** verification scripts, each defaulting to `pageloom-os-production`,
  that never mutate anything — they only ever call `gcloud storage objects list`,
  `gcloud transfer operations list`, or `gcloud functions logs read`.
- One **restore-drill** script that performs the §10 verification-restore procedure against
  an explicit, non-production target project — it fails closed (throws before running any
  command) if the target is `pageloom-os-production`, missing, or malformed, and this is
  proven by an automated test suite, not just documented intent (see below).

**Important scope note**: this tooling was added by a repository-only change. It has been
unit-tested (pure logic — argument construction, freshness thresholds, the production
target guard) but has **not yet been exercised against real GCP/Firebase infrastructure** —
doing so requires a human with `gcloud`/Firebase credentials, which this change deliberately
does not use or require. The next quarterly restore drill (§10's cadence) is the right time
to run it for real and record the result below, the same way the 2026-08-31 and 2026-09-02
entries elsewhere in this file record actual live runs.

### Verification commands and expected output

```bash
node scripts/backup-verification/verify-firestore-backup.mjs
node scripts/backup-verification/verify-storage-transfer.mjs
node scripts/backup-verification/verify-watchdog-freshness.mjs
```

Each prints a JSON evidence report to stdout and exits non-zero if what it found is stale or
nothing was found, so they can be wired into a cron/CI freshness check directly. Expected
results when the backup mechanisms are healthy:

| Script | Expected `status` | Expected evidence |
|---|---|---|
| `verify-firestore-backup.mjs` | `"fresh"` | `latest` within the last ~24-27h (daily export at `30 2 * * *` agency-timezone); `objectCount` > 0 |
| `verify-storage-transfer.mjs` | `"fresh"` | `latest` within the last ~7-8.5 days (weekly transfer); `successCount` > 0 |
| `verify-watchdog-freshness.mjs` | `heartbeatFound: true`, `concerningEvents: []` | A `watchdog.heartbeat` entry within the last 6h (the function's own schedule); no `watchdog.*_stale`/`watchdog.check_failed`/`watchdog.service_health_incident` entries in the window |

A `"STALE"` or `"unknown"` status, or any `concerningEvents` entry, is evidence of a real
problem and should be investigated the same way as a live Cloud Monitoring alert (§9's
P1–P10 policies) — this tooling is an independent, repository-side cross-check of the same
mechanisms, not a replacement for them.

### Restore-drill workflow, evidence, and rollback

```bash
# 1. Inspect the plan first - prints the exact commands, runs nothing:
node scripts/backup-verification/restore-drill.mjs \
  --target-project <your-non-production-project-id> \
  --export-date <YYYY-MM-DD> \
  --dry-run

# 2. Only once satisfied, drop --dry-run to actually perform the restore into the target:
node scripts/backup-verification/restore-drill.mjs \
  --target-project <your-non-production-project-id> \
  --export-date <YYYY-MM-DD>
```

**Verification before any restore**: the script resolves `--target-project`'s identity via a
read-only `gcloud projects describe` call and re-checks the *API-resolved* project id (not
just the CLI argument) is not production, immediately before running the import. If the
resolved id doesn't exactly match what was requested, it refuses to continue.

**Expected results of a healthy drill** (mirroring the real 2026-08-31 restore drill in
§10): the import command completes, the target project's restored database contains the
same document count and top-level collections as the source export's known state, and a
sample document reads back with all fields intact. Record the actual counts/evidence here
(or in a dated addition to §10) the next time this is run for real.

**Bucket permission the import needs (found in the 2026-12-10 drill)**: the *target* project's
Firestore service agent (`service-<target project number>@gcp-sa-firestore.iam.gserviceaccount.com`)
must be able to read the production backup bucket. `roles/storage.objectViewer` alone is **not**
enough — the import fails with `PERMISSION_DENIED: Service account does not have access to Google
Cloud Storage file` until `roles/storage.legacyBucketReader` (bucket metadata + object listing) is
also granted. Both are read-only, bucket-level, for that one service account. Granting and removing
them is a production IAM change and needs the explicit approval required by the repository
`CLAUDE.md`; remove both as soon as the drill's data has been verified and the database deleted.

**Windows**: `gcloud` is `gcloud.cmd` there. `lib/exec.mjs` runs it through the shell only after
checking every argument against a strict allow-list (no shell metacharacters), so the verification
and restore-drill scripts work on Windows without losing the no-injection guarantee. Before this
fix they failed with `spawnSync gcloud ENOENT`. Two more bugs, found when the first one was fixed and
`verify-firestore-backup.mjs` was run for real, are fixed in the same change: it listed
`gs://<bucket>/firestore/` (which lists nothing — exports are in dated sub-folders; it now lists
`firestore/**`), and it read camelCase timestamps while `gcloud` returns `creation_time` /
`update_time` (it now accepts both). On 2026-12-10 it reports `fresh`, 919 objects, latest
2026-12-10T00:31:03Z. The other two scripts were also run for real on 2026-12-10 (read-only) and
needed no change: `verify-storage-transfer.mjs` reports `fresh` (16 operations, all successful,
latest 2026-12-06T03:00:25Z, threshold 204h) and `verify-watchdog-freshness.mjs` reports
`heartbeatFound: true` (last 2026-12-10 08:43:05Z) with `concerningEvents: []`.

### Drill evidence: 2026-12-10

- Source: `gs://pageloom-os-production-backups/firestore/2026-12-10` (daily export, `SUCCESSFUL`,
  00:30–00:31 UTC). Target: project `pageloom-portal-backup`, temporary database
  `pageloom-restore-drill-20261210`, location `eur3` (same as production), PITR off.
- Import operation `SUCCESSFUL` (12:48:45–12:49:04 UTC).
- Verification (read-only): top-level collection document counts in the restored database matched
  live production exactly — `discoveryInvites` 1, `discoverySessions` 11, `organizations` 1,
  `rateLimits` 125, `systemAdministrators` 2, `systemOperations` 1. Sub-collections and field
  values were **not** compared.
- Cleanup: database deleted (12:50 UTC, list verified empty); both temporary bucket grants removed
  and the bucket policy verified to contain no binding for the target's service agent.
- Old drill database: the leftover production database `pageloom-restore-drill-20260903` (3
  top-level collections) was deleted on 2026-12-10 13:06 UTC, with explicit approval, after the
  restore above was verified and a read-only dependency check found nothing using it (no code or
  config reference, no Cloud Run service, Scheduler job or function, no access in the last 30
  days, no backup schedule). Production now holds only the `(default)` database (`eur3`), which
  was not touched.

**Rollback**: because the restore only ever writes into the isolated `--target-project`
(never into `pageloom-os-production`, enforced as above), there is no production rollback to
perform — production is untouched throughout. "Rollback" for the drill itself means deleting
the temporary restored database, which is always a separate, manual step:

```bash
# Printed by restore-drill.mjs at the end of a real run - never executed automatically:
gcloud firestore databases delete --database=<database> --project=<target> --quiet --format=json
```

### Tests proving production cannot be selected as a restore target

`scripts/backup-verification/lib/project-guard.test.mjs`,
`scripts/backup-verification/lib/gcloud-commands.test.mjs`, and
`scripts/backup-verification/restore-drill.test.mjs` together prove, at every layer from the
raw CLI argument down to the exact `gcloud` invocation, that `pageloom-os-production` (in any
case, with any surrounding whitespace) and a missing/empty target are always rejected before
any command is constructed or run. Run via `npm run test:backup-tooling` (chained onto the
root `npm test`, so CI covers it on every PR with no workflow-file change required).

## 14. Backup functions: verification and upgrade state (2026-11-23)

Labels: **[PROD]** read-only check against `pageloom-os-production`; **[CODE]** proven by tests;
**[EMU]** proven on the local/CI Firestore emulator; **[NOT VERIFIED]** could not be tested.

- **[PROD]** Exactly 2 functions (Gen 2, `europe-west1`, `nodejs22`): `dailyFirestoreBackup`
  (512Mi, 540s, `pageloom-backup`, Scheduler `30 2 * * *` Asia/Jerusalem, retry 3) and
  `backupFreshnessWatchdog` (512Mi, 60s, `pageloom-workers`, `every 6 hours` UTC, retry 3). Cloud Run
  invoker is only each function's own service account (no `allUsers`). 0 Pub/Sub, 0 Eventarc
  triggers, 0 Cloud Build triggers, 0 user-managed SA keys. Production still runs
  firebase-functions 6.6.0 / firebase-admin 13.10.0 (the deployed source and lockfile are byte-
  identical to commit `1b5dd19`).
- **[PROD]** Daily exports SUCCESSFUL every day (e.g. 2026-11-23: 1,229 documents); 90 dated folders
  kept (lifecycle working); bucket: PAP enforced, UBLA, versioning, 30-day retention, 7-day soft delete.
- **[CODE][EMU]** `main` (firebase-functions 7.4.0, firebase-admin 14.5.1, google-auth-library 11.3.4,
  TypeScript 7, Vitest 5): the deploy manifest of both functions is identical to the deployed one
  (same names, region, memory, timeout, service accounts, schedules, retry) - a targeted deploy
  updates both in place. TypeScript 7 emits byte-identical JS.
- **Rollback point:** `1b5dd19`. Verified 2026-11-23: it builds, its 33 tests pass, its `lib/` is
  byte-identical to what runs in production, it has no hosting target and no OS functions, and its
  rules files equal `main`'s. A targeted functions deploy touches no rules or indexes.
- **[EMU]** Restore round-trip: 1,200 documents seeded with the deployed Admin SDK, exported, imported
  into a fresh emulator and verified (ids, strings/unicode, numbers, booleans, null, timestamps,
  geopoints, bytes, arrays, nested maps, references, subcollections).
- **[NOT VERIFIED]** A real managed-export import (`gcloud firestore import` of a GCS export into a
  temporary database). The last real drill was 2026-08-31 (§10). It creates a temporary cloud
  database (a small cost), so it needs its own approval; use `restore-drill.mjs` (§13) against a
  non-production project. Note: the §13 scripts call `gcloud` through `execFileSync`, which cannot
  start `gcloud.cmd` on Windows - run them from Linux/macOS/Cloud Shell.
- **[PROD] Monitoring gaps FIXED 2026-11-23 03:40 UTC** (approved; `sec-monitoring-p1-p7.sh --execute`):
  - P1's log metric `pageloom_firestorebackup_app_error` used to filter on
    `resource.labels.function_name`, which Gen 2 runtime logs do not have, so that condition could
    never fire. It now filters on `resource.type="cloud_run_revision" AND
    resource.labels.service_name="dailyfirestorebackup" AND severity>=ERROR` (minus the
    `already_completed|already exists` duplicates). Verified after the change: it matches the
    service's 142 runtime log entries of the last 30 days, 0 of them errors. A log-based metric
    counts only from the change onward (no backfill).
  - P7's uptime condition on the retired, disabled `pageloom-os-production.web.app` (permanent 404)
    was removed; the policy is now "PageLoom P7 - Cloud Run 5xx ratio" with its 5xx condition,
    notification channel and alert strategy unchanged. The other 8 policies were verified unchanged.
  - The uptime check itself still exists (its deletion was not approved); no alert uses it any more.
    It can be deleted later with `--delete-uptime` as its own approved step.
  - Undo: `sec-monitoring-p1-p7.sh --restore <snapshot-dir> --execute`; the snapshot taken right before
    the change is kept by the operator outside the repository.

- **[PROD] Stale per-revision incidents (found 2026-11-23, fix prepared, NOT applied):** 13 incidents
  were open, none a backup failure. 3x P10 "Watchdog heartbeat missing" on OLD watchdog revisions
  (00017/00018/00019): the dead-man condition has no cross-series aggregation, so each deploy leaves the
  replaced revision's heartbeat series absent and a false incident opens ~14 h later (expect one for
  revision 00020 ~14 h after the 2026-11-23 deploy). 10x P5 memory on OS services deleted 2026-11-19.
  Fix: `scripts/ops/sec-monitoring-group-by-service.sh` groups those two conditions by
  `resource.label.service_name` (verified read-only: one heartbeat series across revisions; one memory
  series per service). Approval: `APPROVE PRODUCTION MONITORING: P5 + P10 GROUP BY SERVICE`.

### Prepared fixes (2026-11-23) - scripts; each change needs its own approval

All three are dry-run by default (`--execute` to apply), guard on the state found in the audit, and
print their undo. Never run them between 00:00 and 01:00 UTC (daily export at 00:30 UTC).

- **P1 + P7** - `scripts/ops/sec-monitoring-p1-p7.sh`: **APPLIED 2026-11-23** (see above). Its guard
  now refuses to run again, because production no longer matches the pre-fix state.
- **IAM least privilege** - `scripts/ops/sec-backup-iam-least-privilege.sh`, three stages in order. Proof
  is NOT taken from a duplicate-path (`already_completed`) answer. Each stage: (1) refuses to start
  unless the previous phase's permission matrix passes (`check <phase>`, Policy Troubleshooter,
  read-only, evaluates IAM conditions - `scripts/backup-verification/check-backup-iam.mjs`); (2) exporter
  only: the old role is removed only after the troubleshooter shows export granted BY THE NEW ROLE;
  (3) the new phase's matrix must pass or the stage prints its rollback; (4) `verify`: one manual run
  of each job - the export call's audit entry must show `datastore.databases.export` granted=true and
  the watchdog a clean heartbeat (interim); (5) `verify-scheduled` after the next 00:30 UTC run - the
  definitive check (`verify-scheduled-backup.mjs`): a NEW scheduled export, permission granted in the
  audit log, operation SUCCESSFUL, completion marker, run record `started`, clean watchdog heartbeat.
  Tested against a stub gcloud + fake troubleshooter (`sec-backup-iam.test.mjs`). Stages:
  `exporter` (replace `datastore.importExportAdmin` - which includes import - with custom role
  `pageloomFirestoreExporter`: export + read-only metadata/operations, (default) database only;
  evidence: every ExportDocuments audit entry checks only `datastore.databases.export`), `bucket`
  (remove `pageloom-backup`'s objectAdmin on the backups bucket - the Firestore service agent writes the
  files), `workers` (remove `pageloom-workers`' `datastore.user` - the watchdog never uses Firestore).
- **Real restore drill** - `scripts/ops/sec-restore-drill.sh` `create -> import -> verify -> delete` into a
  temporary `pageloom-restore-drill-YYYYMMDD` database (never `(default)`; import only into an empty
  database). `verify` (`verify-restore.mjs` + `lib/restore-compare.mjs`) treats the export as a time
  window, not a snapshot: documents that existed before it started must all be restored; those
  unchanged since must be field-identical; those changed during/after it need only exist; those
  created during/after it are not required. PASS also needs the import operation SUCCESSFUL, the
  restored count = the export's = the import's, and >= 90% of restored documents verified
  field-by-field - otherwise INCONCLUSIVE, so a partial restore can never PASS. It walks "missing
  parent" documents (read-only test 2026-11-23: production walk = 1,229 = the export's own count).
  Cleanup: `delete` refuses non-drill names and delete-protected databases, polls until the database
  is gone (exit 4 delete failed / 5 still listed); a failed import exits 6 and says to delete;
  `status` flags drill databases older than 24 h as LEFTOVER. All paths tested with a stub gcloud
  (`sec-restore-drill.test.mjs`). Firestore keeps export operations only ~30 days: drill from a recent
  export.

**Storage noncurrent versions (re-checked 2026-11-23): no change needed.** The backups bucket's
`age: 90` Delete rule has no `isLive` condition, so it also removes noncurrent versions once they are
90 days old - they cannot accumulate (12 exist, ~0 bytes, from 2026-08-27..31, removed within days).
The main and media-backup buckets already delete noncurrent versions 90 days after they become
noncurrent. (Correction to the earlier "unbounded noncurrent growth" note.)

**Leftover from an earlier drill:** database `pageloom-restore-drill-20260903` (no delete protection)
still exists in the production project; deleting it is `scripts/ops/sec-drill-db.sh delete` and needs
its own approval.
