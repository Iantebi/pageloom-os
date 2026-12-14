#!/usr/bin/env bash
# Creates two Cloud Monitoring LOG-BASED alert policies for the Feedback module, so PageLoom staff get an email
# (through an EXISTING email notification channel) when a client submits a round and when a site is finally approved.
# Nothing else changes: no code, no new vendor, no secrets. The Portal writes these structured log lines itself:
#   {"severity":"NOTICE","event":"feedback.round_submitted","tenantId","siteId","round","items","at"}
#   {"severity":"NOTICE","event":"feedback.approved","tenantId","siteId","rounds","at"}      (no names, emails or digests)
#
# PRODUCTION-CHANGING (Monitoring). Approval: APPROVE PRODUCTION MONITORING: FEEDBACK ALERTS
# Usage: feedback-alerts.sh [--project pageloom-portal-prod] [--execute] [--channel projects/<project>/notificationChannels/<id>]   dry run by default
#        feedback-alerts.sh --remove [--execute]                                                    undo: delete the two policies
# Without --channel the script only LISTS the project's email channels (read-only) so you can pick one; --execute needs --channel.
# Safe to run twice: a policy that already exists (same display name) is skipped. Policies live in the project's alerting setup
# and are only useful once the Portal that writes the log lines is deployed.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/../iam/h2-common.sh"
# The Feedback log lines are written by the Portal, which runs in the Portal project, so alerts belong there (not in the OS project that
# h2-common.sh defaults to). Only these two projects are accepted.
PROJECT="pageloom-portal-prod"

NAME_SUBMITTED="PageLoom Feedback - round submitted"
NAME_APPROVED="PageLoom Feedback - final approval"
CHANNEL=""; REMOVE=false
while [[ $# -gt 0 ]]; do
  case "$1" in
    --execute) EXECUTE=true ;;
    --remove) REMOVE=true ;;
    --project) [[ $# -ge 2 ]] || { echo "--project needs a value" >&2; exit 2; }; PROJECT="$2"; shift ;;
    --channel) [[ $# -ge 2 ]] || { echo "--channel needs a value" >&2; exit 2; }; CHANNEL="$2"; shift ;;
    *) echo "usage: $0 [--project pageloom-portal-prod|pageloom-os-production] [--execute] [--channel projects/<project>/notificationChannels/<id>] | --remove [--execute]" >&2; exit 2 ;;
  esac
  shift
done
case "$PROJECT" in pageloom-portal-prod|pageloom-os-production) ;; *) echo "ABORT: --project must be pageloom-portal-prod or pageloom-os-production" >&2; exit 2 ;; esac
$EXECUTE || echo "### DRY RUN - nothing is changed. ###"
preflight

# Existing policy names for a display name (read-only); empty when there is none.
existing() { gcloud alpha monitoring policies list --project="$PROJECT" --filter="displayName=\"$1\"" --format="value(name)" 2>/dev/null | tr -d '\r' || true; }

if $REMOVE; then
  for n in "$NAME_SUBMITTED" "$NAME_APPROVED"; do
    found="$(existing "$n")"
    if [[ -z "$found" ]]; then echo "-- \"$n\": not present, nothing to remove"; continue; fi
    while IFS= read -r pol; do [[ -n "$pol" ]] && run gcloud alpha monitoring policies delete "$pol" --project="$PROJECT" --quiet; done <<< "$found"
  done
  exit 0
fi

if [[ -z "$CHANNEL" ]]; then
  echo "-- email notification channels in $PROJECT (read-only):"
  gcloud alpha monitoring channels list --project="$PROJECT" --filter='type="email"' --format="value(name,displayName)" 2>/dev/null | tr -d '\r' | sed 's/^/   /' || true
  if $EXECUTE; then echo "ABORT: pass --channel <one of the names above>" >&2; exit 1; fi
  echo "(dry run continues with a placeholder channel; pass --channel to preview the real command)"
  CHANNEL="projects/${PROJECT}/notificationChannels/<CHANNEL_ID>"
else
  [[ "$CHANNEL" =~ ^projects/${PROJECT}/notificationChannels/[0-9]+$ ]] || { echo "ABORT: --channel must look like projects/${PROJECT}/notificationChannels/<digits>" >&2; exit 1; }
  if $EXECUTE; then
    kind="$(gcloud alpha monitoring channels describe "$CHANNEL" --project="$PROJECT" --format="value(type)" 2>/dev/null | tr -d '\r' || true)"
    [[ "$kind" == "email" ]] || { echo "ABORT: $CHANNEL is not an existing email channel (type='$kind')" >&2; exit 1; }
  fi
fi

SNAP="$(mktemp -d)"
make_policy() { # $1 display name, $2 log event, $3 what happened (shown in the email), $4 output file
  node -e '
const [name, ev, what, channel, out] = process.argv.slice(1);
const policy = {
  displayName: name, combiner: "OR", enabled: true,
  conditions: [{ displayName: name + " (log line)", conditionMatchedLog: { filter: "jsonPayload.event=\"" + ev + "\"" } }],
  alertStrategy: { notificationRateLimit: { period: "300s" }, autoClose: "1800s" },
  notificationChannels: [channel],
  userLabels: { app: "pageloom-feedback" },
  documentation: { mimeType: "text/markdown", content: "**" + what + "**\n\nOpen the Portal, section \"Feedback dashboard\", to see the site and the requests. The log entry that triggered this alert carries tenantId, siteId and the round (no personal data).\n\nNothing is lost if this email is missed: the dashboard always shows what waits for the team." },
};
require("fs").writeFileSync(out, JSON.stringify(policy, null, 2));' "$1" "$2" "$3" "$CHANNEL" "$4"
}

create_one() {
  local name="$1" ev="$2" what="$3" file="$SNAP/$(echo "$2" | tr '.' '_').json"
  if [[ -n "$(existing "$name")" ]]; then echo "-- \"$name\": already exists, skipping"; return 0; fi
  make_policy "$name" "$ev" "$what" "$file"
  echo "-- \"$name\": log filter jsonPayload.event=\"$ev\", rate limit 5 min, channel $CHANNEL"
  run gcloud alpha monitoring policies create --project="$PROJECT" --policy-from-file="$file"
}
create_one "$NAME_SUBMITTED" "feedback.round_submitted" "A client submitted a feedback round and it is waiting for the team."
create_one "$NAME_APPROVED" "feedback.approved" "A client gave the final approval of a website."

if $EXECUTE; then
  echo "-- post-check"
  for n in "$NAME_SUBMITTED" "$NAME_APPROVED"; do echo "   $n: $(existing "$n" | head -1)"; done
  echo "   Undo: $0 --remove --execute"
fi
