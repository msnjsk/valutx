# VaultX

A self-hosted password manager, designed so that the server stores only data it cannot read.

> **Production candidate, not released. Do not store real passwords.** Nobody independent has reviewed the encryption.
> The vault works in development, for test data. A production server refuses to store items until the
> review is done.

## Start

```sh
pnpm install
pnpm setup:dev
pnpm dev
```

Then open <http://127.0.0.1:3100>. Requirements and other commands are in the
[development guide](docs/development/DEVELOPMENT_GUIDE.md).

## What exists

- Web app: design system, navigation, light and dark theme, strict Content Security Policy
- Accounts: registration with email confirmation, sign-in, second factor, recovery key, devices, sessions,
  auto-lock. The master password stays in the browser
- API: configuration, logging, error handling, rate limits, health checks, OpenAPI
- Database schema with 23 models, a restricted application role, and tests of the constraints
- Browser extension for Chrome and Edge: fills in logins after a click, offers to save new and changed ones, search,
  generator, lock. No access to websites unless the user allows it
- Encryption package with test vectors, used for accounts and the vault
- Vault, for test data: seven item types, folders, tags, favourites, search on the device, one-time codes,
  password history, trash with a retention time
- Security centre: weak, reused, old and duplicate passwords, a score, recommendations, and an optional check
  against known leaks that sends no password
- Sync between devices, and offline use on devices where the user turns it on: open and change the vault without
  the server, send the changes later, and keep both versions when two devices changed the same item
- Files at items, encrypted on the device
- Sharing a copy by link, with an end date, a password and "only once", and a list of who opened it
- Encrypted backup file with its own password, restoring it in any account, and import of CSV files from other password managers
- Emergency contact who can read the vault after a waiting time, and notifications in the app and by mail
- Generator for passwords and passphrases
- Administration page with the state of the server, accounts and events, without any access to a vault
- Docker images and Compose files with nginx, optional TLS, backup and restore

## Documentation

| Topic                                     | File                                                                     |
| ----------------------------------------- | ------------------------------------------------------------------------ |
| System design and phase plan              | [SYSTEM_ARCHITECTURE.md](docs/architecture/SYSTEM_ARCHITECTURE.md)       |
| Inside each app                           | [COMPONENT_ARCHITECTURE.md](docs/architecture/COMPONENT_ARCHITECTURE.md) |
| Threats and cryptographic decisions       | [THREAT_MODEL.md](docs/security/THREAT_MODEL.md)                         |
| Encryption specification                  | [ENCRYPTION_ARCHITECTURE.md](docs/security/ENCRYPTION_ARCHITECTURE.md)   |
| Keys, password change, rotation           | [KEY_MANAGEMENT.md](docs/security/KEY_MANAGEMENT.md)                     |
| Accounts and sign-in                      | [AUTHENTICATION.md](docs/security/AUTHENTICATION.md)                     |
| Browser extension: matching and autofill  | [AUTOFILL.md](docs/security/AUTOFILL.md)                                 |
| Sharing, files, backups, emergency access | [SHARING_FILES_BACKUP.md](docs/security/SHARING_FILES_BACKUP.md)         |
| Passkeys (proposal)                       | [PASSKEY_ARCHITECTURE.md](docs/security/PASSKEY_ARCHITECTURE.md)         |
| Recovery                                  | [RECOVERY_MODEL.md](docs/security/RECOVERY_MODEL.md)                     |
| Brief for the independent review          | [REVIEW_BRIEF.md](docs/security/REVIEW_BRIEF.md)                         |
| Our own review and tests before release   | [SECURITY_REVIEW.md](docs/security/SECURITY_REVIEW.md)                   |
| Security gates                            | [SECURITY_CHECKLIST.md](docs/security/SECURITY_CHECKLIST.md)             |
| Tables and metadata privacy               | [DATABASE_SCHEMA.md](docs/database/DATABASE_SCHEMA.md)                   |
| API                                       | [API_DOCUMENTATION.md](docs/api/API_DOCUMENTATION.md)                    |
| Installation                              | [DOCKER_DEPLOYMENT.md](docs/deployment/DOCKER_DEPLOYMENT.md)             |
| Backups                                   | [BACKUP_RESTORE.md](docs/deployment/BACKUP_RESTORE.md)                   |

The encryption design and its code have not been independently reviewed.
