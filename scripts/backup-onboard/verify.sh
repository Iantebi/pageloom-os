#!/bin/bash
# Connectivity-free full verification of one backup repo: run backup, check SHA256 manifest, restore test.
# usage: verify.sh <slug>   (set SKIPBUILD=1 to skip npm ci/build)
set -uo pipefail
ORG="${PAGELOOM_ORG:-PageLoom-studio}"; R="$ORG/base44-$1"; W="$(mktemp -d)"
gh workflow run backup.yml --repo "$R" >/dev/null || exit 1; sleep 15
ID=$(gh run list --repo "$R" --workflow backup.yml --limit 1 --json databaseId --jq '.[0].databaseId')
for i in $(seq 1 120); do st=$(gh run view "$ID" --repo "$R" --json status,conclusion --jq '"\(.status) \(.conclusion)"'); case "$st" in completed*) break;; esac; sleep 10; done
echo "backup run $ID: $st"; case "$st" in *success) ;; *) exit 1;; esac
git -c core.autocrlf=false clone -q "https://github.com/$R.git" "$W/c"; cd "$W/c"
node -e "const fs=require('fs'),c=require('crypto');const m=JSON.parse(fs.readFileSync('daily/_manifest.json'));let bad=0;for(const f of m.files)if(c.createHash('sha256').update(fs.readFileSync('daily/'+f.path)).digest('hex')!==f.sha256)bad++;const s=JSON.parse(fs.readFileSync('STATUS.json'));console.log('files',m.files.length,'media',m.counts.media,'sha-mismatch',bad,'skipped',JSON.stringify(m.skipped),'secret_flags',s.secret_flags,'last_success',s.last_success_utc);process.exit(bad||s.secret_flags?1:0)" || { echo "INTEGRITY/SECURITY FAIL"; exit 1; }
if [ -z "${SKIPBUILD:-}" ]; then cp -r daily "$W/r" && cd "$W/r" && (npm ci --no-audit --no-fund --ignore-scripts >/dev/null 2>&1 || npm install --no-audit --no-fund --ignore-scripts >/dev/null 2>&1); echo "npm exit $?"; npm run build >/dev/null 2>&1; echo "build exit $?"; T=$(find src -name '*.test.*' 2>/dev/null | head -20); [ -n "$T" ] && node --test $T 2>&1 | grep -E "^# (pass|fail)" | tr '\n' ' '; echo; fi
rm -rf "$W"
