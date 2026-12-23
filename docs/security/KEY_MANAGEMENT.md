# Key management

Status: **approved by the owner on 2026-12-23, not independently reviewed.** The key operations exist in
`packages/crypto`. The flows with the server follow from Phase 3 on. The formats are in
[ENCRYPTION_ARCHITECTURE.md](ENCRYPTION_ARCHITECTURE.md).

## 1. Keys

| Key                 | Origin                      | Lives in                                 | Server sees                        | Ends                         |
| ------------------- | --------------------------- | ---------------------------------------- | ---------------------------------- | ---------------------------- |
| Master key          | Argon2id of the password    | KDF worker, during unlock                | Never                              | Overwritten after derivation |
| Authentication key  | HKDF of the master key      | Client, during sign-in                   | Briefly, at sign-in; stores a hash | Password change              |
| Wrapping key        | HKDF of the master key      | Client memory, not extractable           | Never                              | After unlock                 |
| Vault key           | Random, 32 bytes            | Client memory, not extractable           | Only wrapped                       | Lock; replaced by rotation   |
| Envelope key        | HKDF of the vault key       | Client memory, during one operation      | Never                              | After the operation          |
| File key            | Random, 32 bytes            | Client memory, while a file is processed | Only wrapped                       | With the file                |
| Recovery key        | Random, 20 bytes            | Paper or another place the user chooses  | Never                              | Replaced or removed          |
| TOTP encryption key | Random, set by the operator | Server environment                       | Yes. **Not part of the vault**     | Rotated by the operator      |

Keys are never written to disk, `localStorage`, `IndexedDB`, a URL or a log.

## 2. Registration

The client creates the user salt, the vault id and the vault key; derives the keys; and sends the
salt, the profile, the authentication key and the wrapped vault key. Before it reports success, it
opens the wrapped vault key once, as a check. The account needs a user id before encryption, so the
client creates that UUID as well and the server refuses one that exists.

## 3. Unlock

```mermaid
sequenceDiagram
  participant C as Client
  participant S as Server
  C->>S: Email
  S-->>C: Salt, profile
  Note over C: Refuse a profile that is not in the list
  Note over C: Argon2id, HKDF
  C->>S: Authentication key
  S-->>C: Session, user id, wrapped vault key
  Note over C: Open the wrapped vault key,<br/>overwrite the bytes, keep a non-extractable key
```

For an unknown email the server answers with the default profile and a salt that is always the same
for that email, computed with a server secret (T15). An answer with the `strong` profile still shows that
the account exists.

Unlocking with cached data works without the server. A client that has a cached wrapped vault key
also uses its cached salt and profile.

## 4. Lock

The client drops all keys, decrypted records and search indexes, and ends the workers. JavaScript
cannot guarantee that memory is erased. Buffers are overwritten where the code controls them; strings,
such as the password field, cannot be.

## 5. Password change

1. The user enters the current password, even when unlocked. It is needed to open the vault key in a
   form that can be wrapped again.
2. The client creates a new salt, derives new keys and wraps the **same** vault key.
3. The client sends the current and the new authentication key with the new wrapped key.
4. The server replaces verifier, salt, profile and all wrapped vault keys in **one transaction**,
   increases `credentialVersion` and ends the other sessions.

A password change does not protect against somebody who already has the vault key, or who has an old
backup and the old password (T25). The interface must offer rotation when the user suspects this.

## 6. Vault key rotation

1. Synchronise, then open every record. If one cannot be opened, stop and tell the user; do not drop
   it.
2. Create a new vault key with `keyVersion + 1`. Encrypt every item, folder, tag and history entry
   again. Wrap the file keys again; file contents are not encrypted again.
3. Send everything in one request. The server applies it in one transaction, and only if the vault
   revision has not changed. Otherwise the client starts again.
4. Recovery keys and emergency contacts still hold the old key. The server removes these
   configurations in the same transaction, and the user is asked to create them again.

Limits: a person who copied old ciphertext and the old key keeps access to that copy. File contents
stay readable for somebody who already knew the file key. Passwords that may be known have to be
changed at the websites.

The client must not start a rotation, or accept a new vault key, because a server asks for it.

## 7. Schema changes that this design needs

Found while checking the design against the Phase 1 schema. They belong to the phase that uses them,
each with a migration.

| Phase | Change                                                                          | Reason                                                              |
| ----- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| 3     | `UserCredential`: CHECK for the list of profiles and a salt of exactly 16 bytes | The present CHECK allows 19 MiB with 2 passes                       |
| 3     | `User.id` is supplied by the client at registration                             | It is part of the context of the wrapped vault key                  |
| 3     | `RecoveryConfiguration.vaultId`, or limit an account to one vault               | A user can have several vaults, but recovery stores one wrapped key |
| 3     | `RecoveryConfiguration.verifier`                                                | The server must check a recovery attempt; there is no column for it |
