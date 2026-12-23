# Recovery model

Status: **approved by the owner on 2026-12-23, not independently reviewed.** Creating and reading a
recovery key exists in `packages/crypto`. The server side and the screens do not exist yet.

## 1. Principle

The server cannot open a vault, so it cannot reset a master password. Without the password **and**
without a recovery method that was set up before, the data is lost. The interface must say this at
registration, and must not have a "reset password" button that suggests something else.

| Situation                                     | Result                                                      |
| --------------------------------------------- | ----------------------------------------------------------- |
| Password forgotten, recovery key available    | Vault opened; a new password is set                         |
| Password forgotten, unlocked device available | Export from that device. It cannot set a new password       |
| Password forgotten, nothing else              | **Data lost.** The account can be deleted and created again |
| Second factor lost, password known            | Second-factor recovery code. It does not open a vault       |
| Administrator resets an account               | Access to the account at most, never to the vault           |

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

## 3. Emergency contact (Phase 8, not specified yet)

Requirements that the later design has to meet:

- A published scheme for encryption to a public key, such as HPKE (RFC 9180).
- The user compares the fingerprint of the contact's key outside VaultX before the first use. The
  verified key is then stored **inside the encrypted vault**. If the server later offers another key,
  the client refuses it.
- The waiting period is enforced by the server only. A dishonest server and the contact together can
  skip it (T10), and the setup screen must say so.

## 4. Threats

| Threat                                         | Answer                                                       |
| ---------------------------------------------- | ------------------------------------------------------------ |
| Server replaces the recovery envelope          | It cannot create one that opens; recovery fails              |
| Server removes the recovery envelope           | Not preventable. Encrypted exports are the protection        |
| Server asks the client to enable recovery      | Only the user can start it, and it needs the master password |
| Attacker uses a stolen recovery key            | Second factor, message by email, removal in the settings     |
| Recovery key is old after a vault key rotation | The configuration is removed and the user is told            |
