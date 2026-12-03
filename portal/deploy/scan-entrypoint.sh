#!/bin/bash
# Start clamd, wait until it accepts connections, then start the service. If clamd never becomes ready the container exits (fail closed).
set -e
clamd &
ready=0
for _ in $(seq 1 120); do
  if (exec 3<>/dev/tcp/127.0.0.1/3310) 2>/dev/null; then ready=1; break; fi
  sleep 1
done
[ "$ready" = "1" ] || { echo "clamd did not become ready" >&2; exit 1; }
exec node_modules/.bin/tsx src/scan-server.ts
