#!/usr/bin/env bash
# deploy/up.sh: brings Agents OS up to date on the server (/opt/aos): pulls the branch, builds the
# images and starts what changed. The panes come back by themselves; to watch them:
#   docker exec -it aos-app tmux attach -t av
#
#   deploy/up.sh             pull, build, start
#   deploy/up.sh --no-pull   build and start what is checked out
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="$ROOT/deploy/.env"
compose() { docker compose -f "$ROOT/deploy/compose.yml" "$@"; }

pull=1
case "${1:-}" in
  --no-pull) pull=0 ;;
  "") ;;
  *) echo "usage: deploy/up.sh [--no-pull]" >&2; exit 2 ;;
esac

if [ ! -f "$ENV_FILE" ]; then
  echo "[up] $ENV_FILE is missing: copy deploy/.env.example there and fill it in" >&2
  exit 1
fi
if [ "$(stat -c %a "$ENV_FILE")" != 600 ]; then
  echo "[up] $ENV_FILE holds the keys: chmod 600 $ENV_FILE" >&2
  exit 1
fi
for name in AUTH_USER AUTH_PASSWORD_HASH SESSION_SECRET OBSERVABILITY_DB_PASSWORD; do
  if ! grep -Eq "^$name=.+" "$ENV_FILE"; then
    echo "[up] $name is empty in $ENV_FILE" >&2
    exit 1
  fi
done
if ! docker network inspect shared_network >/dev/null 2>&1; then
  echo "[up] the network shared_network (the n8n stack's) does not exist" >&2
  exit 1
fi

cd "$ROOT"
if [ $pull = 1 ]; then
  echo "[up] git pull"
  git pull --ff-only
fi
echo "[up] building $(git rev-parse --short HEAD)"
compose build
compose up -d --remove-orphans
compose ps
echo "[up] the session: docker exec -it aos-app tmux attach -t av"
