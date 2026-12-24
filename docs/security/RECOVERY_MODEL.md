# Recovery model

Status: **approved by the owner on 2026-12-23, not independently reviewed.** The recovery key
(Settings, Recovery, and `/recover`) and the emergency contact are built.

## 1. Principle

The server cannot open a vault, so it cannot reset a master password. Without the password **and**
without a recovery method that was set up before, the data is lost. The interface must say this at
registration, and must not have a "reset password" button that suggests something else.

| Situation                                                  | Result                                                                                                |
| ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Password forgotten, recovery key available                 | Vault opened; a new password is set                                                                   |
| Password forgotten, unlocked device available              | Read and copy item by item. A backup needs the password                                               |
| Password forgotten, backup file and its password available | New account, and restore the backup there                                                             |
| Password forgotten, emergency contact named                | The contact can read the vault, not set a new password                                                |
| Password forgotten, nothing else                           | **Data lost.** The server's operator can delete the account (section 1a), and it can be created again |
| Second factor lost, password known                         | Second-factor recovery code. It does not open a vault                                                 |
| Administrator resets an account                            | Access to the account at most, never to the vault                                                     |

**1a.** Deleting an account in the app needs the master password. For somebody who forgot it, the operator of the server
runs `docker compose exec api node dist/admin-cli.js delete-account <email> --yes`, after making sure who asks. There is
no way through a mail on purpose: it would let anybody who can read the mails destroy a vault.

Second-factor recovery codes (`RecoveryCode`) and the vault recovery key are different things. The
interface must use different names for them.

## 2. Recovery key

Optional, created by the user after entering the master password.

1. The client creates 20 random bytes (160 bits). They are shown with a 5-byte checksum, the start of
   their SHA-256 hash, as 40 characters in Crockford Base32, in groups of four. The checksum finds
   typing errors and has no security purpose.
2. With HKDF-SHA-512, empty salt, 32 bytes of output:
   - `recoveryAuthKey = HKDF(recoveryKey, "vaultx/v1/recovery/auth")`
   - `recoveryWrapKey = HKDF(recoveryKey, "vaultx/v1/recovery/wrap")`
3. The vault key is wrapped with `recoveryWrapKey` and the purpose `recovery-vault-key`.
4. The server stores the wrapped key and a hash of `recoveryAuthKey`. Argon2id is not needed here:
   160 random bits cannot be guessed.
5. The key is shown once. The user types part of it to confirm that it was saved.

```mermaid
sequenceDiagram
  participant C as Client
  participant S as Server
  C->>S: Email, recoveryAuthKey
  Note over S: Rate limit, compare hash, second factor if active
  S-->>C: Vault key, wrapped for recovery
  Note over C: Open the vault key,<br/>choose a new password, wrap again
  C->>S: New salt, profile, authentication key, wrapped key
  Note over S: One transaction: replace credentials,<br/>remove the used recovery key, end all sessions
  S-->>C: Done. Message by email
```

After use, the user is asked to create a new recovery key.

**Risk:** whoever has the recovery key and passes the second factor owns the vault. With a stolen
database, the recovery key alone is enough. Users must keep it away from the computer.

## 3. Emergency contact

Specified in [SHARING_FILES_BACKUP.md](SHARING_FILES_BACKUP.md), section 4. In short:

- The contact is another user of this server who has agreed to be one. Both compare a code by telephone or in person
  before the first use.
- After a request, the owner can allow or refuse. Without an answer, access is given after 1 to 30 days.
- The contact can **read** the vault. It is not a way to set a new master password. An owner who has forgotten the password
  can have the contact read out what is needed, and start again with a new account.
- The waiting period is kept by the server only. A dishonest server and the contact together can skip it (T10). The
  setup screen says so.
- After access was given, the contact knows the vault key. Ending the access stops new data only.

An encrypted backup file (section 3 of the same document) is the third way out: it opens with its own password,
without the account and without this server.

## 4. Threats

| Threat                                         | Answer                                                       |
| ---------------------------------------------- | ------------------------------------------------------------ |
| Server replaces the recovery envelope          | It cannot create one that opens; recovery fails              |
| Server removes the recovery envelope           | Not preventable. Encrypted exports are the protection        |
| Server asks the client to enable recovery      | Only the user can start it, and it needs the master password |
| Attacker uses a stolen recovery key            | Second factor, message by email, removal in the settings     |
| Recovery key is old after a vault key rotation | The configuration is removed and the user is told            |
