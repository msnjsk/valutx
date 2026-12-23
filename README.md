# VaultX

A self-hosted password manager, designed so that the server stores only data it cannot read.

> **Early build (Phase 2). Do not store real passwords.** Encryption exists as a separate, tested package
> that nobody independent has reviewed. Accounts and vault storage are not implemented, so nothing can
> be saved.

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
- API: configuration, logging, error handling, rate limit, health checks, OpenAPI
- Database schema with 22 models, a restricted application role, and tests of the constraints
- Browser extension shell: popup and service worker, no permissions
- Encryption package with test vectors (not used by the apps yet)
- Password generation library (not connected to the interface yet)
- Docker images and Compose files with nginx, optional TLS, backup and restore

## Documentation

| Topic                               | File                                                                     |
| ----------------------------------- | ------------------------------------------------------------------------ |
| System design and phase plan        | [SYSTEM_ARCHITECTURE.md](docs/architecture/SYSTEM_ARCHITECTURE.md)       |
| Inside each app                     | [COMPONENT_ARCHITECTURE.md](docs/architecture/COMPONENT_ARCHITECTURE.md) |
| Threats and cryptographic decisions | [THREAT_MODEL.md](docs/security/THREAT_MODEL.md)                         |
| Encryption specification            | [ENCRYPTION_ARCHITECTURE.md](docs/security/ENCRYPTION_ARCHITECTURE.md)   |
| Keys, password change, rotation     | [KEY_MANAGEMENT.md](docs/security/KEY_MANAGEMENT.md)                     |
| Recovery                            | [RECOVERY_MODEL.md](docs/security/RECOVERY_MODEL.md)                     |
| Brief for the independent review    | [REVIEW_BRIEF.md](docs/security/REVIEW_BRIEF.md)                         |
| Security gates                      | [SECURITY_CHECKLIST.md](docs/security/SECURITY_CHECKLIST.md)             |
| Tables and metadata privacy         | [DATABASE_SCHEMA.md](docs/database/DATABASE_SCHEMA.md)                   |
| API                                 | [API_DOCUMENTATION.md](docs/api/API_DOCUMENTATION.md)                    |
| Installation                        | [DOCKER_DEPLOYMENT.md](docs/deployment/DOCKER_DEPLOYMENT.md)             |
| Backups                             | [BACKUP_RESTORE.md](docs/deployment/BACKUP_RESTORE.md)                   |

The encryption design and its code have not been independently reviewed.
