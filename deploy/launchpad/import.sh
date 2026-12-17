#!/usr/bin/env bash
# import.sh <export.tar>: replaces the production Strapi's content with a Strapi export
# (`strapi export --no-encrypt [--no-compress]`, taken from the developer's machine): entries in
# every locale, drafts and published, media files, links and configuration. Content types come
# from the image, not from the export. Admin users and API tokens are not part of an export and
# stay as they are.
#
# Takes a backup first (Postgres dump + uploads) in deploy/launchpad/backups/.
set -euo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
src=${1:?usage: import.sh <export.tar or .tar.gz>}
[ -f "$src" ] || { echo "[import] no file $src" >&2; exit 1; }

mkdir -p "$DIR/imports" "$DIR/backups"
name=$(basename "$src")
if [ "$(cd "$(dirname "$src")" && pwd)/$name" != "$DIR/imports/$name" ]; then
  cp "$src" "$DIR/imports/$name"
fi

stamp=$(date -u +%Y%m%dT%H%M%SZ)
echo "[import] backup → backups/$stamp-*"
docker exec lp-db pg_dump -U strapi -d strapi -Fc > "$DIR/backups/$stamp-db.dump"
docker exec lp-strapi tar -C /opt/app/public -czf - uploads > "$DIR/backups/$stamp-uploads.tgz"
chmod 600 "$DIR/backups/$stamp-"*

echo "[import] importing $name"
docker exec lp-strapi node_modules/.bin/strapi import -f "/imports/$name" --force
echo "[import] done; to undo: restore backups/$stamp-db.dump (pg_restore --clean) and the uploads"
