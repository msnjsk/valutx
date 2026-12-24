# Database schema

Source: [`apps/api/prisma/schema.prisma`](../../apps/api/prisma/schema.prisma). CHECK constraints
that Prisma cannot express are in the migration SQL. All tables are in use; `ServerConfiguration` has only the time and size of
the last backup. The contents of attachments are not in the database but in files (`ATTACHMENTS_DIR`), under a random name.

```mermaid
erDiagram
  User ||--|| UserCredential : has
  User ||--o| UserSecuritySettings : has
  User ||--o| TwoFactorConfiguration : has
  User ||--o{ RecoveryCode : has
  User ||--o{ UserDevice : registers
  UserDevice ||--o{ UserSession : opens
  User ||--|| Vault : owns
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

`ServerConfiguration` and `EmailVerification` stand alone. The second one holds addresses that are not
confirmed yet, for one hour, with the hash of the link token.

## Rules enforced by the database

| Rule                                                                         | How                                   |
| ---------------------------------------------------------------------------- | ------------------------------------- |
| An item cannot use a folder or tag of another vault                          | Composite foreign keys with `vaultId` |
| A session cannot use a device of another user                                | Composite foreign key with `userId`   |
| A folder that still has items or subfolders cannot be deleted                | `NoAction`                            |
| An item without ciphertext is a tombstone, and a tombstone has no ciphertext | CHECK                                 |
| Emails are stored in lower case                                              | CHECK                                 |
| A share is not opened more often than allowed                                | CHECK, against races                  |
| Key derivation uses one of the accepted profiles and a 16-byte salt          | CHECK, second line behind the client  |
| An account has one vault and at most one active recovery key                 | Unique indexes                        |
| The API cannot change the schema                                             | Role `vaultx_app`                     |

Deleting a user deletes all their rows. Audit entries stay, without the user id.

## Plaintext columns and what they reveal

Everything not listed is ciphertext, a wrapped key, a hash or a random id.

| Column                                                         | Why it is plaintext                | What it reveals                                         |
| -------------------------------------------------------------- | ---------------------------------- | ------------------------------------------------------- |
| `User.email`                                                   | Sign-in and messages               | Who has an account                                      |
| `User.status`, `role`, timestamps                              | Access control                     | Account age, administrators                             |
| `UserCredential.kdf*`                                          | Needed before sign-in              | Cost of guessing the password                           |
| `UserSecuritySettings.*`                                       | The server enforces retention      | Preferences                                             |
| `UserDevice.name`, `type`, `browser`, `os`, `lastActiveAt`     | Device list for the user           | Devices and activity                                    |
| `SyncState` revision and time                                  | Device list for the user           | When a device last had the whole vault                  |
| `UserSession` timestamps                                       | Expiry                             | Activity                                                |
| `VaultItem.folderId`, `Folder.parentId`, `VaultItemTag`        | Folder rules and sync              | Shape of the folder tree and group sizes, not names     |
| `VaultItem`, `Folder`, `Tag` timestamps and `revision`         | Sync, trash retention              | Number of items, times of changes, what is in the trash |
| `PasswordHistory.itemId`, `createdAt`                          | Limit on the number of entries     | Which items have a password, and when it was changed    |
| Length of any ciphertext                                       | Unavoidable                        | Approximate size; see decision D6                       |
| `Attachment.ciphertextSize`                                    | Quotas                             | File size                                               |
| `Attachment.itemId`, timestamps                                | Limits, and deletion with the item | Which items have files, and when they were added        |
| `Share` limits and timestamps                                  | Enforcement                        | That and when something was shared                      |
| `ShareAccess.ipPrefix`                                         | Lets the owner spot misuse         | Approximate network of the reader                       |
| `RecoveryConfiguration.contactUserId`, `method`                | Routing of requests                | Who trusts whom                                         |
| `RecoveryConfiguration.waitingPeriodDays`, `RecoveryRequest.*` | Enforcement                        | Waiting time, requests and answers                      |
| `UserCredential.publicKey`                                     | Others encrypt for it              | Who agreed to be a contact                              |
| `AuditLog.ipAddress`, `event`, `details`                       | Investigating incidents            | Location and behaviour. Deleted after 180 days          |
| `EmailVerification.email`                                      | Sending the link                   | Who started a registration. Deleted within two hours    |
| `Notification.type`, `details`                                 | Display                            | Security events, never secrets                          |

**Deliberately absent:** item category, title, website, username and favourite flag. The client
filters after decryption.

`TwoFactorConfiguration.totpSecretCiphertext` is encrypted with a key that the _server_ holds. It
protects sign-in and is not part of the zero-knowledge boundary.

## Known gaps

- Passkeys need a table; see [PASSKEY_ARCHITECTURE.md](../security/PASSKEY_ARCHITECTURE.md).
- PostgreSQL does not prevent cycles in the folder tree. `VaultService` checks for them, and for a depth of
  more than 10, after each change of a folder.
