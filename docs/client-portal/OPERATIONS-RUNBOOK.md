# Client Portal: operations runbook (systems, costs, maintenance, recovery)

Status 2026-12-15. Production: `pageloom-portal-prod` (project number 528826610064), live revision `portal-api-00004-smm`. Pilot `pageloom-portal-pilot` and backup project `pageloom-portal-backup` exist. The unrelated live system `pageloom-os-production` is never touched by anything here. This file holds no secrets and no client data. Hebrew owner steps: `OWNER-GUIDE-HE.md`, `FIRST-CLIENT-HE.md`, `FINAL-READINESS-HE.md`.

## 1. Systems map
| Part | What it is | Where |
|---|---|---|
| Web | Hosting site, rewrite `**` to Cloud Run (unpinned) | `portal.pageloom.co.il`, `pageloom-portal-prod.web.app` |
| API | Cloud Run `portal-api` (europe-west1), public, auth enforced in code | image from `deploy/cloudbuild-api.yaml` |
| Scan | Cloud Run `portal-scan`, private, only `portal-api` may invoke (ClamAV + re-encode) | fail-closed (E3 D1) |
| Data | Firestore (Admin SDK only; rules deny clients), buckets `-quarantine`, `-clean`, `-published` | tenant isolation by server membership |
| Auth | Identity Platform: email+password, TOTP second factor mandatory for owner/admin | |
| Backup | Daily Scheduler `portal-backup-daily` 03:00 Asia/Jerusalem calls `/api/internal/backup-all`; objects in `gs://pageloom-portal-backup-data/prod/` (write-once, 14 day retention, versioning, public access prevented) | `BACKUP-OPERATIONS.md` for the other apps |
| Alerts | 7 policies, one email channel "PageLoom portal alerts": 5xx, site down, scan errors, backup failed, scheduler failed, Feedback round submitted, Feedback final approval | |
| Owner screen | "ניהול לקוחות" at `/` for the owner role; `/api/owner/clients` | server-enforced |

Roles: owner (creates clients, freezes, invitations), admin/staff (rounds, resolution, enquiries), client (edit, publish, feedback, enquiries of own tenant), approver (client designated for final approval and publish authorization).

## 2. Cost (from `PRODUCTION-COST-ESTIMATE.md`, estimate, not an invoice)
About 2 NIS a month idle and 3 NIS with one to three clients (up to about 7 NIS high case), plus the pilot project about 1.7 NIS if kept. The Feedback alerts add nothing (monitoring alerts are free until September 2027 at the earliest). Not included: mail provider, domain, external security review. Base44 Builder plan is a separate 169 NIS a month (unlimited apps, 250 credits). Check the Billing page monthly and after the first client round; set a budget alert if none exists (needs owner approval).

## 3. Routine maintenance
| When | What | How |
|---|---|---|
| Daily (automatic) | Backup, alerts | verify only by email silence plus the weekly check |
| Weekly (automatic, once section 8 is set up) | Scanner image rebuild with fresh signatures | approve and deploy it within a day (8.3) |
| Before every client delivery | Scanner signatures at most 8 days old | 8.1; if older, do not deliver |
| Weekly (5 min) | Backup freshness and alerts | read-only: Scheduler job state and last attempt; newest object under `prod/`; no open alert incident |
| Monthly | Billing, token list, access review | Billing page; Base44 token list (read-only tokens only); `gcloud projects get-iam-policy pageloom-portal-prod` and look for unexpected members (no "livecheck", no personal accounts besides the owner) |
| Quarterly | Restore drill | restore one dummy tenant from a backup in a throw-away tenant id (`live/e4-run.ts` does it end to end with dummy data and needs temporary access, see section 6) |
| Before each release | Gate | `node portal/scripts/predeploy-check.mjs`, `tsc`, full suite, secret scan, backup run, then the approval phrase naming the scope |
| After each deploy | Hosting too | `/api/**` rewrite is pinned to the last Hosting deploy; deploy Hosting as well or the new revision gets no traffic |
| Yearly | Retention | owner-run deletion of enquiries older than the agreed period (dry run first) |

## 4. Rollback (each deploy step records the previous name first)
1. Cloud Run: `gcloud run services update-traffic portal-api --to-revisions=<previous>=100 --region europe-west1 --project pageloom-portal-prod` (previous known good: `portal-api-00003-chq`).
2. Hosting: `firebase hosting:rollback --project pageloom-portal-prod --config firebase.prod.json`.
3. Rules: redeploy the previous rules from git.
4. Scanner: section 8.4.
5. Data: restore one tenant from backup through the owner/admin restore endpoint (exact confirmation phrase required), or Firestore point-in-time recovery (7 days).

## 5. Incident basics
- Site down or 5xx: check the alert email, Cloud Run revision logs, then roll back traffic (section 4). Clients keep their published site; the portal is the editing tool only.
- Suspected account compromise: owner uses "revoke sessions" for the user (tokens issued earlier are rejected, E3 A5), disables the account, rotates the invitation (new invitation), reviews `auditLog`.
- Never print or paste: password reset links, TOTP secrets, API key values, hash config. Secrets live in platform stores and a password manager only.

## 6. Temporary access policy (live checks)
Live checks (`portal/live/e3|e4|e5|e6-run.ts`) need a throw-away service account `portal-livecheck`, minimal roles, an isolated login, dummy data only, and removal plus read-only verification at the end. Every use needs a fresh approval naming the scope (root `CLAUDE.md`). Last full set, all 2026-12-15: E3 17/17, E4 9/9, E5 13/13, E6 9/9; nothing remains.

## 7. Known limits (do not hide)
Hebrew email templates for invitation, verification and reset are blocked by Google for the project (R5); mails are English. No notification on a new enquiry (panel only). Sign-in does not survive a page refresh (D5). The public enquiry endpoint accepts any origin; the allowed-origin list only governs browser CORS; abuse is limited by rate limits and the honeypot. Real device and screen-reader tests are not done (R10).

## 8. Scanner signatures (`portal-scan`)
ClamAV signatures are baked into the image at build time, so they age until a newer image is **deployed**. A build alone changes nothing that clients use. Without a check, the signatures reached 19 days old on 2026-12-31 with no alert.

**Status: the files are in the repo, but the triggers, schedulers, service account, IAM bindings and alert policies below do not exist until the owner approves and they are created (8.5). Until then, rely on 8.1.**

### 8.1 Before delivery to a client (mandatory)
The serving image must carry signatures **at most 8 days old**. Read-only:
```powershell
gcloud run services describe portal-scan --region europe-west1 --project pageloom-portal-prod --flatten="status.traffic[]" --format="value(status.traffic.revisionName,status.traffic.percent)"
```
```powershell
gcloud run revisions describe <serving revision> --region europe-west1 --project pageloom-portal-prod --format="value(status.imageDigest)"
```
```powershell
gcloud artifacts docker images list europe-west1-docker.pkg.dev/pageloom-portal-prod/portal/portal-scan --include-tags --filter="version=<sha256:...>" --format="value(tags)"
```
The tag `sig-YYYYMMDD` is the date. No such tag, or more than 8 days old: rebuild and deploy (8.3) before delivering.

### 8.2 What runs automatically
| When (Asia/Jerusalem) | What | Alert |
|---|---|---|
| Sunday 04:00 | `portal-scan-weekly`: `deploy/cloudbuild-scan.yaml` from `main`. Self-test: EICAR blocked, clean sample passes, loaded database at most 48 hours old. Only then is the image pushed. | build failed, or "new image waiting for deploy approval" |
| Daily 07:00 | `portal-scan-age`: `deploy/cloudbuild-scan-age.yaml` reads the serving revision's tag | fails when older than 8 days or unknown |

The weekly image is built from the current `main`, so deploying it also ships any change to the scan service merged since the last deploy. Check `git log <last deployed commit>..main -- portal/src portal/deploy portal/package-lock.json` before approving.

### 8.3 Deploy a new scanner image (needs fresh approval naming this scope, root `CLAUDE.md`)
1. Record the serving revision (8.1). This is the rollback target.
2. Take the digest of the newest `sig-...` image: `gcloud artifacts docker images list europe-west1-docker.pkg.dev/pageloom-portal-prod/portal/portal-scan --include-tags --sort-by=~createTime --limit 3`
3. `gcloud run services update portal-scan --image europe-west1-docker.pkg.dev/pageloom-portal-prod/portal/portal-scan@<sha256:...> --region europe-west1 --project pageloom-portal-prod` (other settings are kept; the revision becomes Ready only after clamd loaded the database).
4. `gcloud run services update-traffic portal-scan --to-latest --region europe-west1 --project pageloom-portal-prod` (required after an earlier rollback, which pins traffic).
5. In the portal, upload one harmless dummy image in a test tenant and confirm it is accepted. If not, 8.4.

### 8.4 Rollback
`gcloud run services update-traffic portal-scan --to-revisions=<previous>=100 --region europe-west1 --project pageloom-portal-prod`. Uploads fail closed while the scanner is broken, so nothing unscanned is published meanwhile. An older image has older signatures: if they exceed 8 days the age alert fires, which is correct; fix and redeploy. Artifact Registry deletes images older than 30 days except the 3 newest, so do not count on an old image for a new deploy.

### 8.5 One-time setup (each step needs the owner's fresh approval; none has been run)
Run in this order after the change is on `main`. These steps are untested until first use; verify each result.
1. Owner connects the GitHub repo to Cloud Build in the console (Cloud Build, Triggers, region europe-west1, Connect repository).
2. Service account `portal-scan-builder` (no keys). Roles: `cloudbuild.builds.editor` (project), `logging.logWriter` (project), `iam.serviceAccountUser` on itself only, `artifactregistry.writer` on repository `portal`, `storage.objectAdmin` on bucket `pageloom-portal-prod-build`, `run.viewer` on service `portal-scan`. No deploy role.
3. Two manual triggers, region europe-west1, branch `main`, that service account: `portal-scan-weekly` (config `portal/deploy/cloudbuild-scan.yaml`, substitutions `_DIR=portal,_TAG=weekly,_BUILD_BUCKET=pageloom-portal-prod-build`) and `portal-scan-age` (config `portal/deploy/cloudbuild-scan-age.yaml`).
4. Two Cloud Scheduler jobs, location europe-west1, time zone Asia/Jerusalem, `POST https://cloudbuild.googleapis.com/v1/projects/pageloom-portal-prod/locations/europe-west1/triggers/<trigger id>:run`, body `{}`, OAuth as `portal-scan-builder`: `0 4 * * 0` and `0 7 * * *`. The existing alert "portal: backup scheduler job failed" matches every Scheduler job error, so it covers them despite its name.
5. Alert policies `deploy/alerts/scan-refresh-failed.json` and `scan-image-ready.json` (put the weekly trigger id in the second), channel "PageLoom portal alerts".
6. Prove it: run both triggers once; force one failure and confirm the e-mail arrives.

Cost estimate (not measured): a few build minutes a week plus about a minute a day, expected within Cloud Build's free minutes; up to two extra Scheduler jobs (about 0.4 NIS each a month beyond the free three) and about 1 NIS of image storage. Well under the 35 NIS budget.

