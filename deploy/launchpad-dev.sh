#!/usr/bin/env bash
# launchpad-dev.sh <dir>: the launchpad pane of the production `av` session (av-prod.sh). Runs
# launchpad's dev servers (Next on :3000, Strapi on :1337), which the design-system ADWs check and
# write to; the factory never starts them itself (demo/software-factory-acp/dev-servers.ts).
#
# Until launchpad is cloned and installed there, it says what is missing and checks again every
# 30 s: the clone, its .env files and the Strapi data arrive in a later step of the deploy.
set -uo pipefail

dir=${1:?usage: launchpad-dev.sh <dir>}

missing() {
  if [ ! -d "$dir/.git" ]; then echo "no clone at $dir"; return 0; fi
  if [ ! -d "$dir/node_modules" ]; then echo "no node_modules: run yarn install in $dir"; return 0; fi
  return 1
}

while reason=$(missing); do
  echo "[launchpad] $reason; checking again in 30 s"
  sleep 30
done

cd "$dir" && exec yarn dev
