#!/usr/bin/env bash
# init-env.sh <tag>: writes deploy/launchpad/.env with fresh random secrets, once. Refuses to touch
# an existing .env: Strapi's keys and the database password must not change under live data.
set -euo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ENV_FILE="$DIR/.env"
tag=${1:?usage: init-env.sh <launchpad commit sha or production>}

if [ -e "$ENV_FILE" ]; then
  echo "[init-env] $ENV_FILE exists: left as is" >&2
  exit 1
fi

# Hex only: no `$`, `,` or `=` for compose or APP_KEYS to trip on
rand() { openssl rand -hex 24; }

umask 077
cat > "$ENV_FILE" <<ENV
LP_TAG=$tag
LP_DB_PASSWORD=$(rand)
APP_KEYS=$(rand),$(rand),$(rand),$(rand)
API_TOKEN_SALT=$(rand)
ADMIN_JWT_SECRET=$(rand)
TRANSFER_TOKEN_SALT=$(rand)
JWT_SECRET=$(rand)
ENCRYPTION_KEY=$(rand)
PREVIEW_SECRET=$(rand)
REVALIDATE_SECRET=$(rand)
ENV
chmod 600 "$ENV_FILE"
echo "[init-env] wrote $ENV_FILE (LP_TAG=$tag)"
