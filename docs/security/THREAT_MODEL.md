# Cryptographic threat model

Status: Phase 1 draft, **not reviewed**. It describes what the Phase 2 protocol must withstand. No
encryption is implemented yet, so none of the mitigations marked "Phase 2" or later exist. VaultX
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

| Id  | Threat                                                                                                         | By                  | Mitigation                                                                                                               | Phase | Residual                                                                                    |
| --- | -------------------------------------------------------------------------------------------------------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------ | ----- | ------------------------------------------------------------------------------------------- |
| T1  | Offline guessing of the master password from stolen data                                                       | E2, E3              | Argon2id with per-user salt; minimum strength at registration; the verifier is hashed again on the server                | 2, 3  | **High for weak passwords.** Each wrapped key is a way to test guesses                      |
| T2  | The server delivers altered web app code that captures the master password                                     | E3                  | CSP stops third-party injection only. The extension and the mobile app are installed and signed separately               | 1, 7  | **High for the web app.** Common to every web-based password manager; must be told to users |
| T3  | The server sends weak KDF parameters, so that the authentication key is easy to attack                         | E3                  | Hard minimum in the client; the client remembers the parameters of a known account and refuses a reduction               | 2     | First sign-in on a new device gets only the hard minimum                                    |
| T4  | A ciphertext is moved to another record, vault or purpose                                                      | E2, E3              | Purpose, vault id, record id and key version are associated data                                                         | 2     | None expected                                                                               |
| T5  | A ciphertext is modified                                                                                       | E1, E3              | Authenticated encryption; the client rejects the record and says so                                                      | 2     | Denial of service                                                                           |
| T6  | The server returns an old version of an item, or hides items                                                   | E3                  | The client keeps the highest revision seen and warns if it decreases. Authenticated vault manifest: decision D5          | 6     | A new device cannot detect it                                                               |
| T7  | Nonce reuse under AES-GCM breaks confidentiality and authenticity                                              | Defect              | Random 96-bit nonces, a message limit per key, tests; or an extended-nonce design: decision D2                           | 2     | Negligible below the limit                                                                  |
| T8  | A ciphertext that decrypts under several keys speeds up password guessing (AES-GCM does not commit to its key) | E3, E5              | Key commitment for password-derived wrapping: decision D3                                                                | 2     | Depends on D3                                                                               |
| T9  | The server replaces the public key of an emergency contact                                                     | E3                  | Users compare fingerprints outside VaultX before the key is wrapped                                                      | 8     | Users may skip the check                                                                    |
| T10 | The server releases an emergency key before the waiting period ends                                            | E3 with the contact | None is possible: the delay is a server policy, not cryptography. The setup screen must say so                           | 8     | **Accepted, documented**                                                                    |
| T11 | A share key leaks through the URL                                                                              | E1, E2              | The key is in the URL fragment, which browsers do not send; `Referrer-Policy: no-referrer`; the access token is separate | 8     | Browser history, chat previews, whoever has the link                                        |
| T12 | A one-time share is read twice                                                                                 | E5                  | Atomic counter with a CHECK constraint; expiry                                                                           | 1, 8  | The recipient can copy the content                                                          |
| T13 | Access to records of another user                                                                              | E5                  | Composite foreign keys; ownership check in every query; cross-user tests                                                 | 1, 3  |                                                                                             |
| T14 | Guessing passwords online                                                                                      | E1, E5              | Rate limits by account and by address in Redis; second factor                                                            | 3     |                                                                                             |
| T15 | Finding out which emails have accounts                                                                         | E1                  | Same answers and similar timing for known and unknown accounts; fake KDF parameters                                      | 3     | Timing differences                                                                          |
| T16 | Theft of a session                                                                                             | E1, E4              | `HttpOnly`, `Secure`, `SameSite=Strict` cookies; tokens stored as hashes; rotation; revocation                           | 3     | A stolen session gives ciphertext, not plaintext                                            |
| T17 | XSS in the web app reads the unlocked vault                                                                    | E4                  | Nonce-based CSP; lint rule against raw HTML; no third-party scripts                                                      | 1     | A flaw that defeats the CSP exposes everything                                              |
| T18 | Autofill on a deceptive site, or into a hidden frame                                                           | E4                  | Rules in COMPONENT_ARCHITECTURE.md                                                                                       | 7     | Compromised legitimate sites                                                                |
| T19 | A page sends messages to the extension                                                                         | E4                  | Sender checks: own id, own origin, not from a tab                                                                        | 1     |                                                                                             |
| T20 | Secrets in logs, errors or crash reports                                                                       | E2                  | Logging by allow-list; error text from the status code; no third-party error reporting                                   | 1     |                                                                                             |
| T21 | Vault data on a stolen device                                                                                  | E6                  | Only ciphertext on disk; unlocked keys never written; auto-lock                                                          | 4, 6  | Same as T1. Swap and hibernation files may hold memory                                      |
| T22 | A malicious dependency                                                                                         | E8                  | Lock file; 24-hour minimum age; install scripts blocked by default; few dependencies                                     | 1     | **Medium.** Client dependencies run beside the vault                                        |
| T23 | Metadata analysis                                                                                              | E2, E3              | Categories and titles encrypted; padding: decision D6                                                                    | 2     | Email, activity times, counts, sizes, folder tree                                           |
| T24 | A revoked device keeps its data                                                                                | E6                  | Revocation ends sessions and sync; offer key rotation and advise changing exposed passwords                              | 3, 6  | Data already on the device cannot be recalled                                               |
| T25 | Old ciphertext can be decrypted after a master password change                                                 | E2                  | A password change only rewraps the vault key; offer full rotation when compromise is suspected                           | 2     | Old backup plus old password still open the old vault                                       |

## 5. Open cryptographic decisions

These need a decision, with a written reason, before Phase 2 code is accepted. The "Proposal" is a
starting point for the reviewer and not a conclusion.

| Id  | Question                                                                                   | Options                                                                                                                                   | Proposal                                                                                                                                                                                                 |
| --- | ------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | How does the client prove that it knows the password?                                      | (a) Authentication key derived with HKDF, hashed again by the server. (b) OPAQUE (RFC 9807), where the server never gets a reusable value | (a): simple and widely used. With (a) the server holds the authentication key briefly at sign-in; that gives it nothing that T1 does not already give                                                    |
| D2  | Which AEAD, and how are nonces kept unique?                                                | (a) AES-256-GCM with random nonces and a limit per key. (b) A subkey per record through HKDF, then AES-256-GCM. (c) XChaCha20-Poly1305    | (b): stays within Web Crypto and makes the limit per key irrelevant                                                                                                                                      |
| D3  | Is key commitment needed?                                                                  | (a) No. (b) For password-derived wrapping. (c) Everywhere                                                                                 | (b), with a published construction. Do not design one                                                                                                                                                    |
| D4  | Argon2id parameters                                                                        | 64 MiB with 3 passes (RFC 9106, second recommendation); lower on weak devices                                                             | Measure on low-end devices. Hard minimum 19 MiB with 2 passes and 1 lane, the OWASP baseline. Browser WASM usually runs lanes one after the other, so lanes above 1 help the attacker more than the user |
| D5  | Is rollback detection needed beyond a revision number?                                     | (a) No. (b) An encrypted manifest of ids and versions                                                                                     | (a) for the first release, with the limit documented                                                                                                                                                     |
| D6  | Hide the length of the plaintext?                                                          | (a) No. (b) Pad to size classes                                                                                                           | (b): cheap, and short secrets are the most revealing                                                                                                                                                     |
| D7  | Which Argon2id library for browsers?                                                       | Compare maintenance, audits, reproducible build and test vectors                                                                          | Decide in Phase 2. Under the CSP, WASM needs `'wasm-unsafe-eval'`, which `apps/web/src/lib/csp.ts` does not allow yet                                                                                    |
| D8  | Where does the unlocked key live in the extension? The service worker is stopped when idle | `chrome.storage.session` (memory only), or an offscreen document                                                                          | Decide in Phase 7                                                                                                                                                                                        |

## 6. Limits that users must be told

1. A forgotten master password means a lost vault, unless recovery was set up before.
2. JavaScript cannot reliably erase secrets from memory. Copies can remain until the memory is
   reused. Buffers are overwritten where possible, and this is not a guarantee.
3. In the web app the user trusts the server at the moment the page loads (T2).
4. The server knows the email address, activity times, the number of items and their approximate
   sizes (T23).
5. The emergency waiting period is enforced by the server, not by cryptography (T10).

## 7. How the claims will be tested

| Property                                             | Test                                            | Phase         |
| ---------------------------------------------------- | ----------------------------------------------- | ------------- |
| Logs and errors contain no secrets                   | `apps/api/src/app.test.ts`                      | **1, exists** |
| Records cannot link across vaults                    | `apps/api/test/database.test.ts`                | **1, exists** |
| The app role cannot change the schema                | `apps/api/test/database.test.ts`                | **1, exists** |
| The extension ignores untrusted senders              | `apps/browser-extension/src/messages.test.ts`   | **1, exists** |
| Password generation is unbiased                      | `packages/password-generator/src/index.test.ts` | **1, exists** |
| Changed, moved or mislabelled envelopes are rejected | Crypto tests and vectors                        | 2             |
| Weak KDF parameters from the server are refused      | Crypto tests                                    | 2             |
| Captured traffic of a full session has no plaintext  | End-to-end test with marker secrets             | 4             |
