# Database schema

Source: [`apps/api/prisma/schema.prisma`](../../apps/api/prisma/schema.prisma). CHECK constraints
that Prisma cannot express are in the migration SQL. Phase 1 creates the tables; no feature uses
them yet.

```mermaid
erDiagram
  User ||--|| UserCredential : has
  User ||--o| UserSecuritySettings : has
  User ||--o| TwoFactorConfiguration : has
  User ||--o{ RecoveryCode : has
  User ||--o{ UserDevice : registers
  UserDevice ||--o{ UserSession : opens
  User ||--o{ Vault : owns
  Vault ||--o{ VaultItem : contains
  Vault ||--o{ Folder : contains
  Vault ||--o{ Tag : contains
  Folder |o--o{ Folder : nests
  Folder |o--o{ VaultItem : groups
  VaultItem ||--o{ VaultItemTag : has
  Tag ||--o{ VaultItemTag : has
  VaultItem ||--o{ PasswordHistory : has
  VaultItem ||--o{ Attachment : has
  UserDevice ||--o{ SyncState : tracks
  Vault ||--o{ SyncState : tracks
  User ||--o{ Share : creates
  Share ||--o{ ShareAccess : logs
  User ||--o{ RecoveryConfiguration : configures
  RecoveryConfiguration ||--o{ RecoveryRequest : receives
  User |o--o{ AuditLog : causes
  User ||--o{ Notification : receives
```

`ServerConfiguration` stands alone.

## Rules enforced by the database

| Rule                                                                         | How                                   |
| ---------------------------------------------------------------------------- | ------------------------------------- |
| An item cannot use a folder or tag of another vault                          | Composite foreign keys with `vaultId` |
| A session cannot use a device of another user                                | Composite foreign key with `userId`   |
| A folder that still has items or subfolders cannot be deleted                | `NoAction`                            |
| An item without ciphertext is a tombstone, and a tombstone has no ciphertext | CHECK                                 |
| Emails are stored in lower case                                              | CHECK                                 |
| A share is not opened more often than allowed                                | CHECK, against races                  |
| KDF parameters are not below the OWASP baseline                              | CHECK, second line behind the client  |
| The API cannot change the schema                                             | Role `vaultx_app`                     |

Deleting a user deletes all their rows. Audit entries stay, without the user id.

## Plaintext columns and what they reveal

Everything not listed is ciphertext, a wrapped key, a hash or a random id.

| Column                                                     | Why it is plaintext           | What it reveals                                             |
| ---------------------------------------------------------- | ----------------------------- | ----------------------------------------------------------- |
| `User.email`                                               | Sign-in and messages          | Who has an account                                          |
| `User.status`, `role`, timestamps                          | Access control                | Account age, administrators                                 |
| `UserCredential.kdf*`                                      | Needed before sign-in         | Cost of guessing the password                               |
| `UserSecuritySettings.*`                                   | The server enforces retention | Preferences                                                 |
| `UserDevice.name`, `type`, `browser`, `os`, `lastActiveAt` | Device list for the user      | Devices and activity                                        |
| `UserSession` timestamps                                   | Expiry                        | Activity                                                    |
| `VaultItem.folderId`, `Folder.parentId`, `VaultItemTag`    | Folder rules and sync         | Shape of the folder tree and group sizes, not names         |
| `VaultItem`, `Folder`, `Tag` timestamps and `revision`     | Sync, trash retention         | Number of items, times of changes                           |
| Length of any ciphertext                                   | Unavoidable                   | Approximate size; see decision D6                           |
| `Attachment.ciphertextSize`                                | Quotas                        | File size                                                   |
| `Share` limits and timestamps                              | Enforcement                   | That and when something was shared                          |
| `ShareAccess.ipPrefix`                                     | Lets the owner spot misuse    | Approximate network of the reader                           |
| `RecoveryConfiguration.contactUserId`, `method`            | Routing of requests           | Who trusts whom                                             |
| `AuditLog.ipAddress`, `event`, `details`                   | Investigating incidents       | Location and behaviour. Phase 3 must set a retention period |
| `Notification.type`, `details`                             | Display                       | Security events, never secrets                              |

**Deliberately absent:** item category, title, website, username and favourite flag. The client
filters after decryption.

`TwoFactorConfiguration.totpSecretCiphertext` is encrypted with a key that the _server_ holds. It
protects sign-in and is not part of the zero-knowledge boundary.

## Known gaps

- Passkeys and email verification tokens need tables. Phase 3 adds them with those features.
- PostgreSQL does not prevent cycles in the folder tree. The sync code must check for them.
