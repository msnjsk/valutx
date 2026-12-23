# Cryptographic threat model

Status: updated for Phase 3, **not independently reviewed**. Accounts and sign-in are built on
`packages/crypto`; vault items cannot be stored yet. Mitigations of later phases do not exist. VaultX
must not be called zero-knowledge or production-ready until an independent review has confirmed it.

## 1. What is protected

| Asset                                                    | Where it may exist in plaintext                                   |
| -------------------------------------------------------- | ----------------------------------------------------------------- |
| Master password                                          | User's memory, client memory during unlock                        |
| Master key, wrapping key                                 | Client memory during unlock                                       |
| Vault key, file keys                                     | Client memory while unlocked                                      |
| Vault content, including titles, websites and categories | Client memory while unlocked                                      |
| Authentication key                                       | Client during sign-in; server memory during verification          |
| TOTP secret of the account                               | Client during setup; server (encrypted at rest with a server key) |
| Metadata: email, times, sizes, counts, folder structure  | Server. See [DATABASE_SCHEMA.md](../database/DATABASE_SCHEMA.md)  |

## 2. Adversaries

| Id  | Adversary         | Capabilities                                                 |
| --- | ----------------- | ------------------------------------------------------------ |
| E1  | Network attacker  | Reads and changes traffic outside TLS                        |
| E2  | Database thief    | Has a copy of the database, backups or attachment files      |
| E3  | Malicious server  | Full control of server code and data, including the operator |
| E4  | Malicious website | Runs scripts in pages that the extension sees                |
| E5  | Other user        | Has a valid account on the same server                       |
| E6  | Device thief      | Has a locked or switched-off device                          |
| E7  | Local malware     | Runs code as the user while the vault is unlocked            |
| E8  | Supply chain      | Controls a dependency or a container image                   |

**Out of scope:** E7 with an unlocked vault, a compromised operating system or browser, a hardware
keylogger, and coercion. A program that can read client memory can read the vault.

## 3. Trust boundaries and data flow

```mermaid
flowchart TB
  subgraph device["Device (trusted while the user controls it)"]
    mp["Master password"] --> kdf["Argon2id"]
    salt["Salt, parameters"] --> kdf
    kdf --> mk["Master key"]
    mk -->|"HKDF, label: auth"| ak["Authentication key"]
    mk -->|"HKDF, label: wrap"| wk["Wrapping key"]
    rng["CSPRNG"] --> vk["Vault key"]
    wk -->|"AEAD"| wvk["Wrapped vault key"]
    vk -->|"AEAD, context as associated data"| env["Item envelopes"]
  end
  subgraph srv["Server (untrusted for confidentiality)"]
    ver["Argon2id verifier"]
    db[("Ciphertext, wrapped keys, metadata")]
  end
  ak ==>|TLS| ver
  wvk ==>|TLS| db
  env ==>|TLS| db
  db ==>|"salt, parameters"| salt
```

Everything that crosses back from the server, including the salt and the KDF parameters, is input
controlled by E3.

## 4. Threats

"Residual" is the risk that remains after the mitigation.

| Id  | Threat                                                                                                                                                        | By                                   | Mitigation                                                                                                                                                  | Phase | Residual                                                                                                                            |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- | ----------------------------------------------------------------------------------------------------------------------------------- |
| T1  | Offline guessing of the master password from stolen data                                                                                                      | E2, E3                               | Argon2id with per-user salt; minimum strength at registration, checked by the client only; the verifier is hashed again on the server                       | 2, 3  | **High for weak passwords.** Each wrapped key is a way to test guesses                                                              |
| T2  | The server delivers altered web app code that captures the master password                                                                                    | E3                                   | CSP stops third-party injection only. The extension and the mobile app are installed and signed separately                                                  | 1, 7  | **High for the web app.** Common to every web-based password manager; must be told to users                                         |
| T3  | The server sends weak KDF parameters, so that the authentication key is easy to attack                                                                        | E3                                   | Fixed list of accepted profiles in the client (D4); the client warns when the profile of a known account became weaker                                      | 2     | A new device accepts any profile in the list                                                                                        |
| T4  | A ciphertext is moved to another record, vault or purpose                                                                                                     | E2, E3                               | Purpose, vault id, record id and key version are associated data                                                                                            | 2     | None expected                                                                                                                       |
| T5  | A ciphertext is modified                                                                                                                                      | E1, E3                               | Authenticated encryption; the client rejects the record and says so                                                                                         | 2     | Denial of service                                                                                                                   |
| T6  | The server returns an old version of an item, or hides items                                                                                                  | E3                                   | The client keeps the highest revision seen and warns if it decreases. No manifest in the first release (D5)                                                 | 4, 6  | The web app remembers it only until it is locked; a new device cannot detect it. One old record under a new revision is not noticed |
| T7  | Nonce reuse under AES-GCM breaks confidentiality and authenticity                                                                                             | Defect                               | A new key for each envelope (D2), random nonces, tests                                                                                                      | 2     | Negligible with a working random source                                                                                             |
| T8  | A ciphertext that decrypts under several keys speeds up password guessing (AES-GCM does not commit to its key)                                                | E3, E5                               | Key commitment in every envelope (D3)                                                                                                                       | 2     | None expected, subject to review                                                                                                    |
| T9  | The server replaces the public key of an emergency contact                                                                                                    | E3                                   | Users compare fingerprints outside VaultX before the key is wrapped                                                                                         | 8     | Users may skip the check                                                                                                            |
| T10 | The server releases an emergency key before the waiting period ends                                                                                           | E3 with the contact                  | None is possible: the delay is a server policy, not cryptography. The setup screen must say so                                                              | 8     | **Accepted, documented**                                                                                                            |
| T11 | A share key leaks through the URL                                                                                                                             | E1, E2                               | The key is in the URL fragment, which browsers do not send; `Referrer-Policy: no-referrer`; the access token is separate                                    | 8     | Browser history, chat previews, whoever has the link                                                                                |
| T12 | A one-time share is read twice                                                                                                                                | E5                                   | Atomic counter with a CHECK constraint; expiry                                                                                                              | 1, 8  | The recipient can copy the content                                                                                                  |
| T13 | Access to records of another user                                                                                                                             | E5                                   | Composite foreign keys; ownership check in every query; cross-user tests                                                                                    | 1, 3  |                                                                                                                                     |
| T14 | Guessing passwords online                                                                                                                                     | E1, E5                               | Rate limits by account and by address in Redis; second factor                                                                                               | 3     | One common password tried for many accounts from many networks                                                                      |
| T15 | Finding out which emails have accounts                                                                                                                        | E1                                   | Same answers for known and unknown accounts; the same hashing work; stable fake salt; registration tells only the owner of the address                      | 3     | Small timing differences; an account with the `strong` profile is recognisable                                                      |
| T16 | Theft of a session                                                                                                                                            | E1, E4                               | `HttpOnly`, `Secure`, `SameSite=Strict` cookies; tokens stored as hashes; rotation; revocation                                                              | 3     | A stolen session gives ciphertext, not plaintext                                                                                    |
| T17 | XSS in the web app reads the unlocked vault                                                                                                                   | E4                                   | Nonce-based CSP; lint rule against raw HTML; no third-party scripts                                                                                         | 1     | A flaw that defeats the CSP exposes everything                                                                                      |
| T18 | Autofill on a deceptive site, or into a hidden frame                                                                                                          | E4                                   | Rules in COMPONENT_ARCHITECTURE.md                                                                                                                          | 7     | Compromised legitimate sites                                                                                                        |
| T19 | A page sends messages to the extension                                                                                                                        | E4                                   | Sender checks: own id, own origin, not from a tab                                                                                                           | 1     |                                                                                                                                     |
| T20 | Secrets in logs, errors or crash reports                                                                                                                      | E2                                   | Logging by allow-list; error text from the status code; no third-party error reporting                                                                      | 1     |                                                                                                                                     |
| T21 | Vault data on a stolen device                                                                                                                                 | E6                                   | Only ciphertext on disk; unlocked keys never written; auto-lock                                                                                             | 4, 6  | Same as T1. Swap and hibernation files may hold memory                                                                              |
| T22 | A malicious dependency                                                                                                                                        | E8                                   | Lock file; 24-hour minimum age; install scripts blocked by default; few dependencies                                                                        | 1     | **Medium.** Client dependencies run beside the vault                                                                                |
| T23 | Metadata analysis                                                                                                                                             | E2, E3                               | Categories and titles encrypted; padding (D6)                                                                                                               | 2     | Email, activity times, counts, sizes, folder tree                                                                                   |
| T24 | A revoked device keeps its data                                                                                                                               | E6                                   | Revocation ends sessions and sync; offer key rotation and advise changing exposed passwords                                                                 | 3, 6  | Data already on the device cannot be recalled                                                                                       |
| T25 | Old ciphertext can be decrypted after a master password change                                                                                                | E2                                   | A password change only rewraps the vault key; offer full rotation when compromise is suspected                                                              | 2     | Old backup plus old password still open the old vault                                                                               |
| T26 | The server changes folders, tags or dates, or moves items to the trash                                                                                        | E3                                   | The relations inside the ciphertext decide (D9)                                                                                                             | 2, 4  | Dates, trash state and deletion are not authenticated                                                                               |
| T27 | After a rotation, the server returns the old salt and the old wrapped vault key. The client opens the replaced key and encrypts new records with it           | E3 with somebody who has the old key | Decided in D10, **not built yet**: a rotation always includes a new master password, and clients refuse a key version lower than the highest they have seen | 4, 6  | The old password, typed on a device that has not seen the new version, still opens the old key                                      |
| T28 | A hostile server repeats the salt of another server where the user has the same email and password, and so receives an authentication key that is valid there | E3                                   | Decided in D11: not prevented. The registration page asks for a password that is used nowhere else; a second factor limits it                               | 3     | **Accepted by the owner.** Access to the account and to ciphertext, not to the vault content                                        |
| T29 | A copied password stays in the clipboard                                                                                                                      | E4, E6                               | The page empties the clipboard after 15 to 120 seconds and on lock, as soon as the browser allows it                                                        | 4     | Clipboard managers and synced clipboards keep copies. If something was copied in another program since, that is lost as well        |
| T30 | One-time code keys are stored next to the passwords                                                                                                           | E6                                   | The form says that an authenticator app on another device is safer                                                                                          | 4     | Whoever opens the vault has both factors of those websites                                                                          |

## 5. Cryptographic decisions

**Approved by the owner on 2026-12-23, not independently reviewed.** Full reasons are in
[ENCRYPTION_ARCHITECTURE.md](ENCRYPTION_ARCHITECTURE.md).

| Id  | Question                                                        | Recommendation                                                                                                                                                                         | Rejected, and why                                                                                                                                 |
| --- | --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | How does the client prove that it knows the password?           | Authentication key through HKDF, hashed again by the server                                                                                                                            | OPAQUE (RFC 9807): keeps the reusable value from the server, but adds a complex protocol and does not stop offline guessing by a malicious server |
| D2  | Which AEAD, and how are nonces kept unique?                     | AES-256-GCM with a new key per envelope, through HKDF-SHA-512 and a random salt                                                                                                        | One GCM key per vault: has a message limit. XChaCha20-Poly1305: not in Web Crypto                                                                 |
| D3  | Is key commitment needed?                                       | Yes, in every envelope, modelled on the AWS Encryption SDK                                                                                                                             | Only for password-derived wrapping: needs a second format and saves 32 bytes per record                                                           |
| D4  | Argon2id parameters                                             | 64 MiB, 3 passes, 1 lane; a fixed list of profiles in the client                                                                                                                       | OWASP minimum as the lower limit: helps a malicious server, and no old account needs it                                                           |
| D5  | Is rollback detection needed beyond a revision number?          | Not in the first release                                                                                                                                                               | Encrypted manifest: detects hidden items, but not a full rollback on a new device. Look at it again in Phase 6                                    |
| D6  | Hide the length of the plaintext?                               | Yes, size classes                                                                                                                                                                      | No padding: reveals the length of short secrets                                                                                                   |
| D7  | Which Argon2id library for browsers?                            | libsodium in a worker, which alone gets `'wasm-unsafe-eval'`                                                                                                                           | hash-wasm: smaller, but no audit found. noble: about 5 times slower                                                                               |
| D8  | Where does the unlocked key live in the extension?              | Open until Phase 7                                                                                                                                                                     |                                                                                                                                                   |
| D9  | Can the server change folders and tags without notice?          | The encrypted copy of the relations decides                                                                                                                                            | Plaintext relations only: the server can reorganise the vault. Question added in Phase 2                                                          |
| D10 | How does a client notice that an old vault key came back (T27)? | **A rotation always includes a new master password, and clients remember the highest key version of each vault.** Decided by the owner on 2026-12-23. The question stays in the review | Remembering alone: does not help a new device. Accepting the risk: rotation would not protect in the case it is made for                          |
| D11 | Should the authentication key depend on the server (T28)?       | **No.** Decided by the owner on 2026-12-23. The question stays in the review                                                                                                           | Server address in the HKDF info: stops the attack, but every password must be entered again when the address changes                              |
| D12 | May a passkey open the vault, or only replace the code?         | **Open.** Proposal: only the code, see [PASSKEY_ARCHITECTURE.md](PASSKEY_ARCHITECTURE.md)                                                                                              | Unlock through the PRF extension: open questions about synced passkeys                                                                            |

## 6. Limits that users must be told

1. A forgotten master password means a lost vault, unless recovery was set up before.
2. JavaScript cannot reliably erase secrets from memory. Copies can remain until the memory is
   reused. Buffers are overwritten where possible, and this is not a guarantee.
3. In the web app the user trusts the server at the moment the page loads (T2).
4. The server knows the email address, activity times, the number of items and their approximate
   sizes (T23).
5. The emergency waiting period is enforced by the server, not by cryptography (T10).

## 7. How the claims will be tested

| Property                                                                                | Test                                               | Phase         |
| --------------------------------------------------------------------------------------- | -------------------------------------------------- | ------------- |
| Logs and errors contain no secrets                                                      | `apps/api/src/app.test.ts`                         | **1, exists** |
| Records cannot link across vaults                                                       | `apps/api/test/database.test.ts`                   | **1, exists** |
| The app role cannot change the schema                                                   | `apps/api/test/database.test.ts`                   | **1, exists** |
| The extension ignores untrusted senders                                                 | `apps/browser-extension/src/messages.test.ts`      | **1, exists** |
| Password generation is unbiased                                                         | `packages/password-generator/src/index.test.ts`    | **1, exists** |
| Changed, moved or mislabelled envelopes are rejected                                    | `packages/crypto/src/envelope.test.ts`             | **2, exists** |
| Weak KDF parameters from the server are refused                                         | `packages/crypto/src/password.test.ts`             | **2, exists** |
| An old password does not open the vault key after a change                              | `packages/crypto/src/keys.test.ts`                 | **2, exists** |
| Passwords and keys are not sent, stored or logged by the server                         | `apps/api/test/auth.test.ts`                       | **3, exists** |
| The web app never sends the password                                                    | `apps/web/src/components/account/account.test.tsx` | **3, exists** |
| Vault content is not sent in a readable form; a hostile server is noticed               | `apps/web/src/lib/vault-store.test.ts`             | **4, exists** |
| No access to records of another account; production stores nothing                      | `apps/api/test/vault.test.ts`                      | **4, exists** |
| Sessions, limits, codes and devices behave as in [AUTHENTICATION.md](AUTHENTICATION.md) | `apps/api/test/auth.test.ts`, `account.test.ts`    | **3, exists** |
| One user cannot reach the devices or sessions of another                                | `apps/api/test/account.test.ts`                    | **3, exists** |
| Captured traffic of a full session has no plaintext                                     | End-to-end test with marker secrets                | 4             |
