#!/usr/bin/env bash
# deploy/lp.sh: the launchpad's production from inside aos-app, through the deployer
# (deploy/deployer/server.mjs). aos-app has no Docker socket; this is how it deploys.
#
#   lp.sh status                  tags running, the job in progress
#   lp.sh history                 past deploys, rollbacks, backups
#   lp.sh deploy <sha> [--drill]  deploy a commit GitHub Actions built; --drill fails the smoke on
#                                 purpose, to watch the automatic rollback
#   lp.sh rollback [sha]          back to an earlier healthy tag (the newest one by default)
#   lp.sh backup                  Postgres dump + uploads, now
#   lp.sh logs next|strapi|db [n] the container's last n log lines
#   lp.sh export [file]           production's content as a Strapi export (tar.gz)
#   lp.sh sync                    export, then import it into the dev Strapi (/workspaces/launchpad)
#
# Needs DEPLOYER_TOKEN (deploy/.env, in aos-app's environment). Exits non-zero when a job fails.
set -euo pipefail

URL=${DEPLOYER_URL:-http://aos-deployer:8080}
: "${DEPLOYER_TOKEN:?DEPLOYER_TOKEN is not set}"
DEV_DIR=${LP_DEV_DIR:-/workspaces/launchpad}

api() {
  local method=$1 path=$2 body=${3:-}
  curl -sS --fail-with-body -X "$method" -H "Authorization: Bearer $DEPLOYER_TOKEN" \
    ${body:+-H "Content-Type: application/json" -d "$body"} "$URL$path"
}

# Prints a job's log as it grows; returns 0 when it ends "ok"
follow() {
  local id=$1 seen=0 out state
  while :; do
    out=$(api GET "/jobs/$id")
    state=$(node -e 'const j=JSON.parse(process.argv[1]);const n=+process.argv[2];for(const l of j.log.slice(n))console.error(l);console.log(j.state+" "+j.log.length)' "$out" "$seen")
    seen=${state#* }
    state=${state% *}
    [ "$state" = running ] || break
    sleep 5
  done
  echo "[lp] $state"
  [ "$state" = ok ]
}

start() {
  local out id
  out=$(api POST "$1" "${2:-}")
  id=$(node -e 'console.log(JSON.parse(process.argv[1]).id)' "$out")
  follow "$id"
}

cmd=${1:-}
shift || true
case "$cmd" in
  status) api GET /status ;;
  history) api GET /history ;;
  deploy)
    sha=${1:?usage: lp.sh deploy <40-character sha> [--drill]}
    drill=false
    [ "${2:-}" = --drill ] && drill=true
    start /deploy "{\"tag\":\"$sha\",\"drill\":$drill}"
    ;;
  rollback)
    body=""
    [ -n "${1:-}" ] && body="{\"tag\":\"$1\"}"
    start /rollback "$body"
    ;;
  backup) start /backup ;;
  logs) api GET "/logs?service=${1:?usage: lp.sh logs next|strapi|db [lines]}&lines=${2:-200}" ;;
  export)
    file=${1:-/tmp/lp-prod-export.tar.gz}
    start /export
    curl -sS --fail -H "Authorization: Bearer $DEPLOYER_TOKEN" -o "$file" "$URL/export/latest"
    echo "[lp] $file ($(stat -c %s "$file") bytes)"
    ;;
  sync)
    file=/tmp/lp-prod-export.tar.gz
    "$0" export "$file"
    echo "[lp] importing into the dev Strapi in $DEV_DIR"
    (cd "$DEV_DIR/strapi" && yarn strapi import -f "$file" --force)
    rm -f "$file"
    ;;
  *)
    sed -n '2,15p' "$0"
    exit 2
    ;;
esac
