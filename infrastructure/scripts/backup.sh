#!/bin/sh
# Saves the database and the attachment files to backups/. They hold ciphertext, wrapped keys, emails and
# metadata, so protect them like the server itself. Usage: infrastructure/scripts/backup.sh
set -eu
cd "$(dirname "$0")/../.."
umask 077
mkdir -p backups
name="backups/vaultx-$(date -u +%Y%m%dT%H%M%SZ)"
trap 'rm -f "$name.dump.partial" "$name.files.tar.partial"' EXIT
# The database first: every file that it names exists already, and files never change.
docker compose exec -T postgres sh -c 'exec pg_dump -U vaultx_owner -Fc "$POSTGRES_DB"' > "$name.dump.partial"
# Reading the table of contents fails on a truncated or damaged archive.
docker compose exec -T postgres pg_restore --list < "$name.dump.partial" > /dev/null
docker compose exec -T api sh -c 'exec tar -C /data -cf - .' > "$name.files.tar.partial"
tar -tf "$name.files.tar.partial" > /dev/null
mv "$name.files.tar.partial" "$name.files.tar"
mv "$name.dump.partial" "$name.dump"
# For the administration page.
bytes=$(($(wc -c < "$name.dump") + $(wc -c < "$name.files.tar")))
docker compose exec -T postgres sh -c 'exec psql -qX -v ON_ERROR_STOP=1 -U vaultx_owner -d "$POSTGRES_DB"' << SQL
INSERT INTO "ServerConfiguration" ("key", "value", "updatedAt")
VALUES ('backup.last', '{"at": "$(date -u +%Y-%m-%dT%H:%M:%S.000Z)", "bytes": $bytes}', now())
ON CONFLICT ("key") DO UPDATE SET "value" = EXCLUDED."value", "updatedAt" = EXCLUDED."updatedAt";
SQL
echo "$name.dump"
echo "$name.files.tar"
