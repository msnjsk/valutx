#!/bin/sh
# Replaces the database content with a dump, and adds the attachment files that were saved with it.
# Usage: restore.sh backups/<file>.dump --yes
set -eu
if [ $# -ne 2 ] || [ "$2" != "--yes" ] || [ ! -f "$1" ]; then
  echo "usage: $0 <dump file> --yes   (this overwrites the current database)" >&2
  exit 2
fi
file="$(cd "$(dirname "$1")" && pwd)/$(basename "$1")"
files="${file%.dump}.files.tar"
cd "$(dirname "$0")/../.."
[ ! -f "$files" ] || tar -tf "$files" > /dev/null
docker compose stop nginx api
# One transaction: if any statement fails, the old data stays.
docker compose exec -T postgres sh -c \
  'exec pg_restore -U vaultx_owner -d "$POSTGRES_DB" --clean --if-exists --single-transaction --exit-on-error' < "$file"
if [ -f "$files" ]; then
  # Names are random and files never change, so nothing is overwritten with something else.
  docker compose run --rm -T --no-deps api sh -c 'exec tar -C /data -xf -' < "$files"
else
  echo "No $files: attachments of this backup cannot be opened unless their files are still here." >&2
fi
docker compose up -d
