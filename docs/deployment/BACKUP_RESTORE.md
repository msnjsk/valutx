# Backup and restore

```sh
infrastructure/scripts/backup.sh                            # writes backups/vaultx-<time>.dump
infrastructure/scripts/restore.sh backups/<file>.dump --yes # replaces the current data
```

- A dump holds everything a database thief would get: emails, metadata, and wrapped keys that allow
  offline guessing of weak master passwords. Encrypt it before it leaves the server, for example
  with `age`, and delete old copies.
- Keep `.env` separately from the dumps. From Phase 3 on it will also hold the key that protects TOTP
  secrets, and without it those cannot be read.
- Redis is not backed up. It holds only short-lived data.
- Attachment files (Phase 8) will need their own backup.
- A restore runs in one transaction. If it fails, the old data stays, and the API is left stopped so
  that you can look; start it with `docker compose up -d`.
- Test a restore regularly on another machine.

Schedule it with cron, for example `15 3 * * * /opt/vaultx/infrastructure/scripts/backup.sh`.
