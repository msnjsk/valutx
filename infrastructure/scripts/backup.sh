#!/bin/sh
# Dumps the database to backups/. The dump has ciphertext, wrapped keys, emails and metadata, so
# protect it like the server itself. Usage: infrastructure/scripts/backup.sh
set -eu
cd "$(dirname "$0")/../.."
umask 077
mkdir -p backups
file="backups/vaultx-$(date -u +%Y%m%dT%H%M%SZ).dump"
trap 'rm -f "$file.partial"' EXIT
docker compose exec -T postgres sh -c 'exec pg_dump -U vaultx_owner -Fc "$POSTGRES_DB"' > "$file.partial"
# Reading the table of contents fails on a truncated or damaged archive.
docker compose exec -T postgres pg_restore --list < "$file.partial" > /dev/null
mv "$file.partial" "$file"
echo "$file"
