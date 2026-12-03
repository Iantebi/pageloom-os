#!/bin/bash
# Start clamd, wait until it accepts connections, then start the service. If clamd never becomes ready the container exits (fail closed).
# SCAN_SELFTEST=1 (used only by the image build) runs the self-test instead of the service.
set -e
clamd &
ready=0
for _ in $(seq 1 120); do
  if (exec 3<>/dev/tcp/127.0.0.1/3310) 2>/dev/null; then ready=1; break; fi
  sleep 1
done
[ "$ready" = "1" ] || { echo "clamd did not become ready" >&2; exit 1; }
if [ "$SCAN_SELFTEST" = "1" ]; then exec tsx scan-selftest.ts; fi
exec tsx src/scan-server.ts
