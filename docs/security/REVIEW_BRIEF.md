# Brief for the independent review

For a cryptographer or security engineer who had no part in the design. The owner needs an answer to
one question: **may the project store real vault data with this design?**

## 1. The product in short

VaultX is a self-hosted password manager for up to a few hundred users per server. Clients are a web
app, a browser extension and later mobile apps. Accounts and sign-in exist since Phase 3. The server must not be able to read vault content, even
if its operator is hostile. Vault storage works in development only, and a production server
refuses to store items. No real data exists, so **every part of the protocol can still be changed without a
migration**.

The design and the code were written by an AI assistant (Claude) and approved by the owner. No person
with cryptographic training has checked them. The second implementation used for the test vectors has
the same author, so it can show slips in the code but not errors in the design.

## 2. Scope

| In scope                                      | Where                                                                                               | Lines |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------- | ----- |
| Protocol                                      | [ENCRYPTION_ARCHITECTURE.md](ENCRYPTION_ARCHITECTURE.md)                                            | 325   |
| Password change, rotation, unlock             | [KEY_MANAGEMENT.md](KEY_MANAGEMENT.md)                                                              | 110   |
| Recovery key                                  | [RECOVERY_MODEL.md](RECOVERY_MODEL.md)                                                              | 60    |
| Threats and decisions                         | [THREAT_MODEL.md](THREAT_MODEL.md)                                                                  | 190   |
| Accounts and sign-in                          | [AUTHENTICATION.md](AUTHENTICATION.md)                                                              | 105   |
| Code, without tests                           | `packages/crypto/src`                                                                               | 1590  |
| Use of the keys in the browser                | `packages/vault-client/src/keys.ts`, `kdf-worker.ts`, `apps/web/src/lib/vault.tsx`                  | 395   |
| Encryption of vault records                   | `packages/vault-client/src/vault-store.ts`, `packages/validation/src/item-content.ts`               | 1080  |
| Offline copy and conflicts                    | `packages/vault-client/src/offline-copy.ts`, `pending.ts`, `apps/web/src/workers/service.worker.ts` | 565   |
| Matching and autofill                         | [AUTOFILL.md](AUTOFILL.md)                                                                          | 125   |
| Sharing, files, backups, emergency access     | [SHARING_FILES_BACKUP.md](SHARING_FILES_BACKUP.md)                                                  | 150   |
| Their use in the browser                      | `apps/web/src/lib`: `files.ts`, `backup.ts`, `shares.ts`, `emergency.ts`                            | 775   |
| Browser extension, without its user interface | `apps/browser-extension/src`                                                                        | 1030  |

The API code for accounts (`apps/api/src/auth`, `apps/api/src/account`, about 1500 lines) is optional:
looking at it is welcome and not needed for the question above. The passkey document is a proposal, and
none of it is built.

The review of the finished product is a separate step before release
(Gate D in the [checklist](SECURITY_CHECKLIST.md)).

Suggested order: specification sections 3 and 4, then `envelope.ts`, `keys.ts` and `password.ts`, then the
threat model with the questions below.

## 3. What the design claims

Please try to break these. The adversary controls the server and knows all of its data, but not the
client code (threat T2 is accepted for the web app) and not the master password.

1. Without the master password or the recovery key, the content of a record cannot be read. The
   attacker can only guess passwords offline, at the cost of one Argon2id computation (64 MiB, 3
   passes) for each guess.
2. The authentication key that the server receives does not help to open the vault, apart from being
   another way to test guesses.
3. A record that was changed, or moved to another id, purpose, vault or key version, does not open.
4. An envelope opens under one key only, so it cannot be used to test many passwords at once.
5. The server cannot lower the cost of the key derivation below the list in the client.
6. Salts, nonces and derived keys do not repeat, except with negligible probability.

## 4. Questions

The first eight are explained in section 11 of the specification.

1. Is the envelope sound? It is **adapted** from the committing suites of the AWS Encryption SDK. The
   main change is the context in the HKDF info. This is the most important question.
2. Is one lane acceptable at 64 MiB and 3 passes?
3. Is the derived authentication key acceptable, or is OPAQUE needed?
4. Is it acceptable that a server can hide records or return old ones?
5. Is one vault key with a derived key per envelope better here than random item keys?
6. Known weakness T27: after a rotation, a server can return the old wrapped vault key. Rotation
   is not built yet. The owner decided that it always includes a new password and that clients remember the
   highest key version (D10). Is that sufficient?
7. Known weakness T28: the authentication key is not tied to a server. The owner accepted this (D11).
   Do you agree?
8. Is the server cryptography sound (specification, section 13)?
9. May a passkey open the vault, or should it only replace the code (D12,
   [PASSKEY_ARCHITECTURE.md](PASSKEY_ARCHITECTURE.md))? This does not block vault storage.
10. Is it acceptable that the optional leak check shows the server five digits of the SHA-1 of each password
    (T31, D13)?
11. Offline use keeps the envelopes and the wrapped vault key in the browser, protected by the master password only
    (T33, D14). Is that acceptable?
12. The extension keeps the open key in the memory of a hidden page (T36, D8). Is that acceptable?
13. Are the rules for matching websites and for filling sound ([AUTOFILL.md](AUTOFILL.md), T18, T37)?
14. Sharing by link: is the derivation from link and password sound, and is the check at the server harmless (D15, T41)?
15. Files and backups: is the use of Tink's streaming format right, in particular the associated data, and that it does not
    commit to its key (D16, D18)?
16. Emergency contact: is HPKE in base mode sufficient here, although it does not show who sent the envelope? Is the comparison of codes
    sound, with the check of the own key (D17, T9, T40)? Is the package `hpke` acceptable without an audit?
17. Is anything missing in the threat model?

## 5. Known limits

- Rollback and hidden records are only partly detected (D5). Times, trash state and deletion are not
  authenticated.
- JavaScript cannot guarantee that secrets are erased. We did not check what remains in the memory of
  libsodium; the worker is meant to be ended after use.
- Not tested: Firefox, Safari, phones and old computers.
- The audit of libsodium that we cite is from 2017 and does not cover its JavaScript build.
- The comparison with the attacks in the USENIX paper (specification, section 9) is our own reading.

## 6. Running the tests

Needs Node.js 24.7 or later and pnpm 10. In the root of the archive:

```sh
pnpm install --frozen-lockfile --filter "@vaultx/crypto..."
pnpm --filter @vaultx/crypto test
```

To write the vectors again with the second implementation, which does not import the package:

```sh
pnpm --filter @vaultx/crypto vectors
```

`test-vectors/vaultx-v1.json` must not change.

The tests of the accounts need Docker, because they use a real database:

```sh
pnpm install --frozen-lockfile
pnpm setup:dev
pnpm test:integration
```

## 7. Result

Please return the form in [REVIEW_FINDINGS_TEMPLATE.md](REVIEW_FINDINGS_TEMPLATE.md), or your own format
with the same content. Please also say what you did **not** look at.
