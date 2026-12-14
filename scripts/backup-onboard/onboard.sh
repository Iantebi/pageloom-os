#!/bin/bash
# Onboard one Base44 app into the PageLoom backup system (no secrets are handled by this script).
# usage: onboard.sh <slug> <base44_app_id> [site_origin] [seed_media_json]
# needs: gh (logged in, admin of the org), git, node 22. Creates a PRIVATE repo, pushes the kit.
# DRY_RUN=1: builds the same files in a local temp folder (no gh, no network, no push) and prints its path; used by the self-test.
set -euo pipefail
ORG="${PAGELOOM_ORG:-PageLoom-studio}"; SLUG="$1"; APP="$2"; SITE="${3:-}"; SEED="${4:-[]}"
KIT="$(cd "$(dirname "$0")" && pwd)"; REPO="$ORG/base44-$SLUG"; W="$(mktemp -d)"
[[ "$APP" =~ ^[0-9a-f]{24}$ ]] || { echo "app id must be 24 hex chars"; exit 1; }
if [ "${DRY_RUN:-}" = "1" ]; then mkdir -p "$W/r"; cd "$W/r"; git init -q -b main; else
gh repo view "$REPO" >/dev/null 2>&1 || gh repo create "$REPO" --private --description "Private backup of Base44 app $SLUG (source + public media only)" >/dev/null
gh repo clone "$REPO" "$W/r" -- -q 2>/dev/null || git clone -q "https://github.com/$REPO.git" "$W/r"
cd "$W/r"; git checkout -q -B main
fi
mkdir -p scripts .github/workflows
printf '* -text\n' > .gitattributes
cp "$KIT/backup.mjs" scripts/; cp "$KIT/backup.yml" "$KIT/freshness.yml" .github/workflows/
node -e "require('fs').writeFileSync('backup.config.json',JSON.stringify({app_id:'$APP',site_origin:'$SITE'||null,seed_media:$SEED},null,2)+'\n')"
printf '# Private backup of Base44 app %s\nSource + public media only. No secrets or customer data. daily/ is refreshed by GitHub Actions with a read-only, app-scoped token (secret BASE44_READONLY_TOKEN). daily/_manifest.json lists SHA256 for every file and every skipped file.\n' "$SLUG" > README.md
git add -A; git -c core.autocrlf=false commit -q -m "Add read-only daily backup, heartbeat and freshness check" || true
if [ "${DRY_RUN:-}" = "1" ]; then echo "DRY_RUN_DIR=$(cygpath -m "$W/r" 2>/dev/null || echo "$W/r")"; exit 0; fi
git push -q origin main
echo "Repo ready: https://github.com/$REPO"
echo "NEXT (you, in your own terminal, hidden prompt; token = Base44 personal access token, One app, Read-only):"
echo "  gh secret set BASE44_READONLY_TOKEN --repo $REPO"
echo "THEN: scripts/backup-onboard/verify.sh $SLUG"
rm -rf "$W"
