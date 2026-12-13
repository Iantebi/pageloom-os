# Backup operations (Base44 apps) - procedure

Policy lives in `CLAUDE.md` ("Backup and platform-independence policy"). This file is the how-to. Generic only:
no client names, app IDs, tokens or data belong here (this repo is PUBLIC). The per-app inventory is kept privately.

## What runs
Each app has one PRIVATE repo `PageLoom-studio/base44-<slug>` containing:
- `daily/` - text source (via Base44 `code/file-list` + `code/content`), lockfile/`.npmrc`/`.gitignore`, and public
  media (images referenced in the source from `*.base44.com|app` or the app's own site). `daily/_manifest.json`
  has SHA256 + size for every file and lists every skipped file with a reason.
- `STATUS.json` - heartbeat written on every run (keeps the schedule alive, feeds freshness checks).
- `backup.config.json` (app id, optional site origin, seed media) and `.github/workflows/{backup,freshness}.yml`.
- Secrets: only `BASE44_READONLY_TOKEN` (and optional `HEALTHCHECK_URL`) as repo-level GitHub secrets.

Schedule: backup 03:17 UTC daily, freshness check 08:45 UTC daily (fails + emails if heartbeat > 36 h, last run
failed, files withheld for secret patterns, or too few files). The backup also pings `HEALTHCHECK_URL` if set.

## Onboard a new app (about 10 minutes)
1. Create a Base44 personal access token: Workspace settings > API keys and tokens > Personal access tokens >
   Create. Access = **One app**, Permission = **Read-only**. Never paste it in chat or a file.
2. `scripts/backup-onboard/onboard.sh <slug> <base44_app_id> [site_origin]` (creates the private repo, pushes the kit).
3. In your own terminal (hidden prompt): `gh secret set BASE44_READONLY_TOKEN --repo PageLoom-studio/base44-<slug>`
4. `scripts/backup-onboard/verify.sh <slug>`: full run, SHA256 check, secret-flag check, throwaway restore (build/tests).
5. Optional external monitor: create a check on a free dead-man's-switch service, then
   `gh secret set HEALTHCHECK_URL --repo ...` with its ping URL (period 1 day, grace 12 h, alert by email).

## Known behaviour
- First API call after an idle period can return 404 for several minutes while Base44 starts the app sandbox; the
  script retries for about 11 minutes. This is not a failure.
- Reads reflect the live sandbox (including unpublished edits). Not included: `.git` history, `.env`, files over
  5 MB or non-UTF-8 files from the API, binaries not referenced by public URLs, secrets, database records, user files.
- Restore on Windows: clone with `git -c core.autocrlf=false`, otherwise line-ending conversion breaks the hashes.
- Restore = copy `daily/` to a new folder, `npm ci`, `npm run build`, re-create secrets/connectors in the new host.

## Stage 2 (not implemented here)
Database records, customer files and connector/config exports are handled separately under the private-data
rules in CLAUDE.md (never in git). See the private Stage 2 plan.

## Incident log

- **2026-12-11 to 2026-12-13, daily backup and freshness check failing on one app (fixed 2026-12-13).** Root cause: on 2026-12-10 the
  repair commit replaced the app's own backup script and workflow with the generic kit versions, which read `backup.config.json`,
  but that file had never been added to that repo (the older script used workflow variables instead). Every scheduled run then
  stopped at `ENOENT backup.config.json`, nothing committed a heartbeat, and the freshness check correctly reported it. Fix:
  added the config file in the private repo, ran the backup (success, 0 skipped, 0 secret flags) and the freshness check (success).
  Prevention: the kit script now prints a clear message when the config is missing and accepts `BASE44_APP_ID` as a fallback;
  `onboard.sh` always writes the config; never replace a repo's script or workflow by hand without `verify.sh`.
- **Disabled schedule:** one other app's workflows are manually disabled in GitHub (not a failure). Re-enable only on the owner's say.
