#!/bin/sh
# Replaces the database content with a dump. Usage: restore.sh backups/<file>.dump --yes
set -eu
if [ $# -ne 2 ] || [ "$2" != "--yes" ] || [ ! -f "$1" ]; then
  echo "usage: $0 <dump file> --yes   (this overwrites the current database)" >&2
  exit 2
fi
file="$(cd "$(dirname "$1")" && pwd)/$(basename "$1")"
cd "$(dirname "$0")/../.."
docker compose stop nginx api
# One transaction: if any statement fails, the old data stays.
docker compose exec -T postgres sh -c \
  'exec pg_restore -U vaultx_owner -d "$POSTGRES_DB" --clean --if-exists --single-transaction --exit-on-error' < "$file"
docker compose up -d
