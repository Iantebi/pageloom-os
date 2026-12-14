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
4. Data: restore one tenant from backup through the owner/admin restore endpoint (exact confirmation phrase required), or Firestore point-in-time recovery (7 days).

## 5. Incident basics
- Site down or 5xx: check the alert email, Cloud Run revision logs, then roll back traffic (section 4). Clients keep their published site; the portal is the editing tool only.
- Suspected account compromise: owner uses "revoke sessions" for the user (tokens issued earlier are rejected, E3 A5), disables the account, rotates the invitation (new invitation), reviews `auditLog`.
- Never print or paste: password reset links, TOTP secrets, API key values, hash config. Secrets live in platform stores and a password manager only.

## 6. Temporary access policy (live checks)
Live checks (`portal/live/e3|e4|e5|e6-run.ts`) need a throw-away service account `portal-livecheck`, minimal roles, an isolated login, dummy data only, and removal plus read-only verification at the end. Every use needs a fresh approval naming the scope (root `CLAUDE.md`). Last full set, all 2026-12-15: E3 17/17, E4 9/9, E5 13/13, E6 9/9; nothing remains.

## 7. Known limits (do not hide)
Hebrew email templates for invitation, verification and reset are blocked by Google for the project (R5); mails are English. No notification on a new enquiry (panel only). Sign-in does not survive a page refresh (D5). The public enquiry endpoint accepts any origin; the allowed-origin list only governs browser CORS; abuse is limited by rate limits and the honeypot. Real device and screen-reader tests are not done (R10).
