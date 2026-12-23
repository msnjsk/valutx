# Encryption specification, version 1

Status: **approved by the owner on 2026-12-23, not independently reviewed.** Sections 3, 4 and 6 are
implemented in `packages/crypto`, and the web app and the API use them for accounts (section 13). The
record content of section 5 is implemented in the web app, for test data only. The words "must" and
"must not" are requirements. VaultX must not be called zero-knowledge until an independent review has
confirmed the design and the implementation.

Related: [THREAT_MODEL.md](THREAT_MODEL.md) (T and D numbers), [KEY_MANAGEMENT.md](KEY_MANAGEMENT.md),
[RECOVERY_MODEL.md](RECOVERY_MODEL.md), [SECURITY_CHECKLIST.md](SECURITY_CHECKLIST.md).

## 1. Decisions

| Id  | Recommendation                                                                                            | Main reason                                                                                        |
| --- | --------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| D1  | The client sends an authentication key derived with HKDF; the server hashes it again with Argon2id        | Few parts. OPAQUE also leaves offline guessing possible for a malicious server                     |
| D2  | AES-256-GCM with a new key for every envelope, derived with HKDF-SHA-512 from a random 32-byte salt       | No key encrypts two messages, so the limit for random nonces does not matter                       |
| D3  | Key commitment in every envelope, modelled on the committing suites of the AWS Encryption SDK             | The derivation of D2 gives it for 32 more bytes, and one format is simpler than two                |
| D4  | Argon2id with 64 MiB, 3 passes, 1 lane. Clients accept only profiles from a built-in list, nothing weaker | There are no old accounts, so there is no reason to accept the weaker OWASP minimum                |
| D5  | No encrypted manifest in the first release. Clients remember the highest revision they have seen          | A new device cannot detect a full rollback in any design without outside state                     |
| D6  | Pad to size classes with ISO/IEC 7816-4 padding                                                           | Hides the length of short secrets at almost no cost                                                |
| D7  | `libsodium-wrappers-sumo` for Argon2id, in its own worker                                                 | Fast and active, and its C library had an external review. For the other fast option we found none |
| D9  | New: the encrypted copy of folder, parent and tag ids decides; the plaintext columns are only an index    | Otherwise the server can silently reorganise the vault                                             |

D8: the unlocked key in the extension is a non-extractable `CryptoKey` in the memory of a hidden page
([AUTOFILL.md](AUTOFILL.md), section 6). It is part of the review.

## 2. Building blocks

| Purpose                               | Algorithm                                                | Implementation                    |
| ------------------------------------- | -------------------------------------------------------- | --------------------------------- |
| Password to master key                | Argon2id, version 0x13 (RFC 9106)                        | libsodium, `crypto_pwhash`        |
| Key derivation                        | HKDF-SHA-512 (RFC 5869)                                  | Web Crypto                        |
| Encryption                            | AES-256-GCM, 96-bit nonce, 128-bit tag (NIST SP 800-38D) | Web Crypto                        |
| Random values                         | Operating system CSPRNG                                  | `crypto.getRandomValues`          |
| Server hash of the authentication key | Argon2id                                                 | Native library, chosen in Phase 3 |

Web Crypto exists only in secure contexts. Over plain HTTP, except on localhost, VaultX must show an
error and must not fall back to another implementation.

## 3. Keys

```mermaid
flowchart TB
  pw["Master password"] --> a2["Argon2id"]
  s["Salt, 16 random bytes"] --> a2
  a2 --> mk["Master key, 32 bytes"]
  mk -->|"HKDF: password/auth"| ak["Authentication key"]
  mk -->|"HKDF: password/wrap"| wk["Wrapping key"]
  ak ==>|"TLS"| srv["Server: Argon2id verifier"]
  r["CSPRNG"] --> vk["Vault key, 32 bytes"]
  wk -->|"envelope: vault-key"| wvk["Wrapped vault key"]
  vk -->|"one envelope per record"| env["Item, folder, tag and history envelopes"]
  vk -->|"envelope: attachment-key"| fk["Wrapped file keys"]
```

1. The password is normalised to Unicode NFC and encoded as UTF-8. It is not trimmed. A password
   that is not valid Unicode is refused.
2. `masterKey = Argon2id(password, salt, profile)`, 32 bytes.
3. With `HKDF(key, info)` = HKDF-SHA-512, empty salt, 32 bytes of output:
   - `authenticationKey = HKDF(masterKey, "vaultx/v1/password/auth")`
   - `wrappingKey = HKDF(masterKey, "vaultx/v1/password/wrap")`
4. The master key is overwritten. It never leaves the worker of section 7.

An empty HKDF salt is sufficient here because the master key is already the output of a salted KDF.
Knowing the authentication key does not reveal the wrapping key, but it is a way to test password
guesses, like the wrapped vault key itself (T1).

### Argon2id profiles

| Profile    | Memory  | Passes | Lanes | Use                            |
| ---------- | ------- | ------ | ----- | ------------------------------ |
| `standard` | 64 MiB  | 3      | 1     | Default                        |
| `strong`   | 128 MiB | 3      | 1     | Choice of the user in settings |

The client must compare the parameters from the server with this list **before** it derives anything,
and must refuse anything else, both weaker and stronger. The salt must be exactly 16 bytes. This
stops a malicious server from asking for a cheap derivation (T3) or for one that exhausts memory.
A client must also warn before it uses a weaker profile than it has seen before for the same account.

RFC 9106 recommends 64 MiB and 3 passes with 4 lanes. We use 1 lane because libsodium supports only
that, and because WebAssembly computes lanes one after the other. The reviewer should confirm this.

Measured on 2026-12-23 on one laptop (Intel Core 5 210H), median of 3. **Phones and old computers are
not measured yet**; that is required before Phase 3.

| Parameters        | libsodium in Node | libsodium in a browser worker | hash-wasm in Node | noble (JavaScript) in Node |
| ----------------- | ----------------- | ----------------------------- | ----------------- | -------------------------- |
| 19 MiB, 2 passes  | 97 ms             | 73 ms                         | 93 ms             | 359 ms                     |
| 64 MiB, 3 passes  | 281 ms            | 420 ms                        | 333 ms            | 1493 ms                    |
| 128 MiB, 3 passes | 584 ms            | 954 ms                        | 678 ms            | not measured               |

All four implementations tried in Node, including Node's own, gave the same output for each row in
which they ran.

## 4. Envelope

Every ciphertext, including wrapped keys, uses this one format.

| Offset | Length | Field                                                 |
| ------ | ------ | ----------------------------------------------------- |
| 0      | 1      | Format version, `0x01`                                |
| 1      | 1      | Suite, `0x01` = HKDF-SHA-512, commitment, AES-256-GCM |
| 2      | 32     | Salt, random                                          |
| 34     | 32     | Key commitment                                        |
| 66     | 12     | Nonce, random                                         |
| 78     | n + 16 | AES-GCM ciphertext, then tag                          |

The overhead is 94 bytes. A wrapped 32-byte key takes 126 bytes.

### Context

The context says what the envelope is. It is not stored; the reader builds it from what it asked for,
never from fields inside the envelope.

```text
context = u8(length of purpose) || purpose in ASCII
       || scopeId (16 bytes) || recordId (16 bytes) || keyVersion (u32, big endian)
```

| Purpose               | Input key                  | `scopeId` | `recordId`    | Padded |
| --------------------- | -------------------------- | --------- | ------------- | ------ |
| `vault-key`           | Wrapping key               | User      | Vault         | No     |
| `recovery-vault-key`  | Recovery wrapping key      | User      | Vault         | No     |
| `vault-item`          | Vault key                  | Vault     | Item          | Yes    |
| `folder`, `tag`       | Vault key                  | Vault     | Folder or tag | Yes    |
| `password-history`    | Vault key                  | Vault     | History entry | Yes    |
| `attachment-key`      | Vault key                  | Vault     | Attachment    | No     |
| `attachment-metadata` | Vault key                  | Vault     | Attachment    | Yes    |
| `totp-secret`         | **Server** key, section 13 | User      | User          | Yes    |

`keyVersion` is the version of the vault key that is used, or that is inside the envelope for the two
wrapping purposes. The purposes `share-info`, `emergency-contact`, `private-key`, `share-payload` and `backup`, and the
contexts for file contents and for HPKE (`attachment-chunk`, `backup-content`, `emergency-vault-key`), are specified in
[SHARING_FILES_BACKUP.md](SHARING_FILES_BACKUP.md).

### Encrypt

```text
salt   = 32 random bytes
nonce  = 12 random bytes
head   = version || suite
encKey = HKDF-SHA-512(inputKey, salt, "vaultx/v1/envelope/encrypt" || 0x00 || head || context), 32 bytes
commit = HKDF-SHA-512(inputKey, salt, "vaultx/v1/envelope/commit"  || 0x00 || head || context), 32 bytes
header = head || salt || commit || nonce
body   = AES-256-GCM(encKey, nonce, plaintext or padded plaintext, header || context)
output = header || body
```

### Decrypt

1. Refuse a length below 94 bytes, or an unknown version or suite. There is no list of older formats
   to try and no fallback.
2. Derive `encKey` and `commit` from the expected context.
3. Compare the commitment without an early exit. Stop on a difference.
4. Decrypt with AES-GCM; then remove the padding, if the purpose is padded.
5. Every failure after step 1 gives the same error, which contains no data of the record.

### Relation to published designs

This is an adaptation and **not** the AWS format. Both derive an encryption key and a commitment
key with HKDF-SHA-512 from one input key and a random 32-byte salt, store the 32-byte commitment, and
compare it in constant time. The differences, which the reviewer should check:

- AWS puts only the suite id and a fixed label in the HKDF info. We add the context to both, so each
  record has its own key and the commitment covers the context as well.
- AWS uses its data key once per message. Our input key is long-lived and the salt makes the keys
  differ. The chance that two 32-byte random salts are equal is negligible.
- The labels, the header layout and the use of AES-GCM without frames are ours.

### Padding

Append `0x80`, then zero bytes up to the next size class. Classes are the multiples of 256 up to 4096,
then the multiples of 4096. The class is always larger than the input. The largest plaintext of a
padded record is 1 MiB. The purpose decides if padding is used; there is no flag to change.

## 5. Plaintext of a record

The plaintext is UTF-8 JSON with `schemaVersion`, the content, `modifiedAt`, and the relations:
`folderId` and `tagIds` for an item, `parentId` for a folder, `itemId` for a history entry and for attachment metadata (D9). If
the plaintext columns of the server differ, the client uses the encrypted values and tells the user.
Moving an item therefore encrypts it again.

The exact fields are in `packages/validation/src/item-content.ts`; the client refuses content that does
not match, and any `schemaVersion` other than 1. A record has at most 250 KiB of plaintext.

An item with a password also has `passwordChangedAt`, which the client sets when that field changes. It is
optional, because items from before Phase 5 do not have it. It was added without a new `schemaVersion`,
since no real data exists. The same holds for `conflictOf` (Phase 6), the id of the item
of which this one is a second version.

Not protected against the server: the trash date, deletion, and the times and revisions it stores.

## 6. Versions and migration

- A change to any algorithm, label or layout gets a new version or suite number. Numbers are never
  reused.
- A client writes only the newest suite. It reads only the suites in its list.
- An old suite is removed by a client that encrypts the vault again and can do nothing else with the
  old format. Broken formats are not kept "for compatibility".
- The server treats envelopes as bytes. It may check the size and the first two bytes.

## 7. Where the code runs

Argon2id runs in a dedicated worker. The worker receives the password and returns the authentication
key and a non-extractable wrapping key.

A browser needs `'wasm-unsafe-eval'` to compile WebAssembly. A worker has the policy from its own
HTTP response, so **only the response of the worker script gets it and the policy of the pages stays
as it is**. Tested on 2026-12-23 in Chromium 156 with the
built package: a worker with the keyword gave the results of the test vectors; the page, and a worker
without the keyword, stopped with an error. Firefox and Safari are not tested yet. The page policy
has `worker-src 'self'`. The worker is one bundled file, `/kdf-worker.js`, whose own policy is
`default-src 'none'; script-src 'wasm-unsafe-eval'`, so it cannot make requests.

If WebAssembly is not available, VaultX must show an error and must not use a slower implementation.
The package checks this before it loads libsodium. The ES module build of 0.8.4 contains no plain
JavaScript fallback; other builds may, so check this again when updating. The extension has the keyword for all of
its pages, because its manifest has one policy for all; the derivation still runs in the worker only.

Vault keys are imported as non-extractable HKDF keys after unlock. This makes copying harder for
injected code; it does not stop such code from decrypting while the vault is unlocked.

## 8. Why libsodium

| Candidate                 | For                                                                    | Against                                                                                                                             |
| ------------------------- | ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `libsodium-wrappers-sumo` | Active; C library reviewed by Matthew Green in 2017 (v1.0.12, v1.0.13) | About 190 KB compressed; the review is old, does not cover the JavaScript build, and we have not checked how far it covers Argon2id |
| `hash-wasm`               | 30 KB, active, no dependencies                                         | We found no audit                                                                                                                   |
| `@noble/hashes`           | Plain JavaScript, no change to the CSP; audited in 2022                | About 5 times slower; we could not confirm that the audit included Argon2                                                           |
| `argon2id` (OpenPGP.js)   | Very small                                                             | Last release 2023; no audit statement in its README                                                                                 |
| Web Crypto                | No dependency                                                          | A draft defines Argon2id; we found no browser that ships it                                                                         |

Only the worker loads the library, so its size does not slow down other pages. Tests compare it with
Node's own Argon2id. If browsers add Argon2id to Web Crypto, the same inputs give the same output and
the library can be removed without a migration.

## 9. Check against known attacks

A 2026 study (Scarlata, Torrisi, Backendal, Paterson, USENIX Security) describes 25 attacks by a
malicious server on Bitwarden, LastPass and Dashlane. We compared the design with their causes:

| Cause in the study                                | Answer here                                                                                                                                                                                                                                                                                             |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Encryption without integrity, old CBC formats     | One authenticated format, no fallback                                                                                                                                                                                                                                                                   |
| Fields or items can be swapped                    | One envelope per record; separate key and associated data per context                                                                                                                                                                                                                                   |
| Website field decrypted and sent to fetch an icon | Decrypted websites must never be sent to the server, icons included                                                                                                                                                                                                                                     |
| Server lowers the KDF cost                        | Fixed list of profiles in the client                                                                                                                                                                                                                                                                    |
| Unprotected metadata                              | Relations are encrypted too (D9); times and deletion remain open                                                                                                                                                                                                                                        |
| Server supplies a vault or organisation key       | The client creates its vault key itself and accepts it only from an envelope it can open with a key derived from the password or the recovery key. The key of another vault, which an emergency contact gets through public-key encryption, is used for reading only: nothing is ever encrypted with it |
| Public keys are replaced                          | Two people compare a code outside VaultX before a vault key is encrypted for somebody, and the device of the contact proves that the shown key is its own (T9)                                                                                                                                          |
| Old state replayed, items hidden                  | Only partly answered (D5)                                                                                                                                                                                                                                                                               |

## 10. Test plan

The tests are in `packages/crypto/src`. Vectors are JSON files in `packages/crypto/test-vectors`, so that
mobile apps can use them. `vaultx-v1.json` is written by `scripts/generate-vectors.mjs`, a second
implementation of this specification that uses only `node:crypto`. The published vectors come from
Wycheproof.

In the Chromium test, encrypting 5000 small records took 0.6 s and decrypting them 0.8 s, on the laptop
of section 3.

| Area       | Tests                                                                                                 |
| ---------- | ----------------------------------------------------------------------------------------------------- |
| Primitives | Argon2id against Node's implementation; HKDF-SHA-512 and AES-GCM against published vectors            |
| Round trip | All purposes, empty input, sizes at each padding border, non-ASCII text                               |
| Tampering  | Change every byte of an envelope in turn, cut it, extend it                                           |
| Context    | Change each context field; open with the wrong key                                                    |
| Commitment | Changed commitment; right commitment with changed body                                                |
| Randomness | Many envelopes of the same input: no repeated salt or nonce. Failure of the random source is an error |
| KDF        | Refuse every profile outside the list; refuse a wrong salt length; no fallback without WebAssembly    |
| Rotation   | New vault key, new password; the old password does not open the new wrapped key                       |
| Versions   | Refuse unknown versions and suites; migrate with a second suite that exists only in the tests         |
| Secrets    | Error messages contain no input                                                                       |

## 11. Questions for the reviewer

1. Is the adapted envelope of section 4 sound, in particular the context in the HKDF info?
2. Is one lane acceptable at 64 MiB and 3 passes?
3. Is D1 acceptable without OPAQUE?
4. Is D5 acceptable for a first release, given that a server can hide or roll back items?
5. Is one vault key for all records, with derived keys per envelope, better here than random item keys?
6. After a rotation a server can return the old wrapped key (T27). The owner decided D10: a
   rotation always includes a new password, and clients remember the highest key version. Is that sufficient?
7. The authentication key is not tied to the server (T28). The owner accepted this in D11. Do you agree?
8. Is the server cryptography of section 13 sound?

## 12. Sources

- [RFC 9106, Argon2](https://www.rfc-editor.org/rfc/rfc9106.html),
  [RFC 5869, HKDF](https://www.rfc-editor.org/rfc/rfc5869.html)
- [NIST SP 800-38D](https://nvlpubs.nist.gov/nistpubs/Legacy/SP/nistspecialpublication800-38d.pdf),
  section 8.3: at most 2^32 encryptions per key with random nonces
- [OWASP Password Storage Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html)
- AWS Encryption SDK specification:
  [HKDF and commitment](https://github.com/awslabs/aws-encryption-sdk-specification/blob/master/framework/transitive-requirements.md),
  [suites](https://github.com/awslabs/aws-encryption-sdk-specification/blob/master/framework/algorithm-suites.md)
- [Bellare and Hoang, committing authenticated encryption](https://eprint.iacr.org/2022/268)
- [Scarlata and others, Zero Knowledge (About) Encryption](https://www.usenix.org/conference/usenixsecurity26/presentation/scarlata)
- [Libsodium assessment, 2017](https://www.privateinternetaccess.com/blog/libsodium-v1-0-12-and-v1-0-13-security-assessment/)
- [Draft: modern algorithms in Web Crypto](https://wicg.github.io/webcrypto-modern-algos/)

## 13. Cryptography on the server

`@vaultx/crypto/server` runs only in the API. None of it can open a vault.

| Purpose                                                                      | Method                                                                                                                |
| ---------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Verifier of the authentication key                                           | Argon2id of Node.js, 19 MiB, 2 passes, 1 lane, 16-byte salt. The input is already the output of the client's Argon2id |
| Session, device and link tokens; recovery codes; recovery authentication key | SHA-256. Only for secrets with at least 80 random bits, never for something a person chose                            |
| Salt of an unknown address                                                   | HMAC-SHA-256 with `AUTH_SECRET`, 16 bytes                                                                             |
| Names of the counters in Redis                                               | HMAC-SHA-256 with `AUTH_SECRET` and another label                                                                     |
| TOTP                                                                         | RFC 6238 with HMAC-SHA-1, checked with the vectors of the RFC                                                         |
| TOTP secret at rest                                                          | Envelope of section 4, purpose `totp-secret`, scope and record id are the user id, key `TOTP_ENCRYPTION_KEY`          |

All comparisons of secrets take constant time. For an unknown address the server does the same Argon2id
work. `node:crypto` contains Argon2id since Node.js 24.7, so no further library is needed.

## 14. Fingerprints for the leak check

`breachFingerprint` is SHA-1 of the UTF-8 password, because the list Pwned Passwords is published in it. It
protects nothing and must not be used for anything else. Of its 40 hexadecimal digits the first five (20 bits)
may leave the device, after the user has agreed; the other 35 never do. This is the range search of that
service, often called k-anonymity. What it reveals is described in the threat model, T31.
