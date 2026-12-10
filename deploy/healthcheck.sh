#!/usr/bin/env bash
# The app container's health check (compose.yml): the backend answers /api/health and every hub
# answers /status. It only reports: a pane's run-loop.sh already restarts what stopped.
set -u
failed=()
curl -fsS -o /dev/null --max-time 5 http://127.0.0.1:3010/api/health || failed+=("backend:3010")
for port in 3003 3005 3007 3009; do
  curl -fsS -o /dev/null --max-time 3 "http://127.0.0.1:$port/status" || failed+=("hub:$port")
done
if [ ${#failed[@]} -gt 0 ]; then
  echo "not answering: ${failed[*]}"
  exit 1
fi
echo ok
