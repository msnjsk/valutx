# Security checklist

A box is ticked only when a named test or a dated review proves it. An intention is not a tick.

## Gate A: before encryption code is written

- [x] The owner has approved the decisions in [ENCRYPTION_ARCHITECTURE.md](ENCRYPTION_ARCHITECTURE.md):
      2026-12-23

## Gate B: before `packages/crypto` counts as finished

- [x] Every row of the test plan (specification, section 10) has a passing test: `packages/crypto/src`
- [x] Test vectors are committed, and a second implementation gives the same results:
      `scripts/generate-vectors.mjs`
- [x] No other package calls `crypto.subtle` or an encryption library (lint rule)
- [x] No `Math.random()` in the repository (lint rule)
- [ ] The worker policy works in Chromium, Firefox and Safari; the page policy is not looser than
      before. Chromium 156 works; Firefox and Safari are not tested
- [x] Without WebAssembly or without HTTPS there is an error and no fallback: `password.test.ts`,
      `primitives.test.ts`
- [ ] Argon2id is measured on a low-end phone and an old laptop
- [x] The library version is pinned, and its integrity hash is in the lock file

## Phase 3: accounts and sign-in

- [x] Limits, sessions, second factor, devices and cross-user access: `apps/api/test/auth.test.ts`,
      `apps/api/test/account.test.ts`
- [x] The password does not leave the browser: `apps/web/src/components/account/account.test.tsx`
- [x] The whole journey was done by hand in Chromium, on 2026-12-23
- [ ] Tested with a real mail server and a real certificate
- [ ] Firefox and Safari

## Phase 6: sync and offline use

- [x] The copy on the device has no readable content; conflicts lose nothing: `apps/web/src/lib/offline.test.ts`. The
      tests fail when one of eleven rules is broken on purpose
- [x] Revoked devices: `apps/api/test/vault.test.ts`, `sync-settings.test.tsx`
- [x] Two separate browsers and a production build, with the server switched off in between: Edge, 2026-12-23
- [ ] Firefox, Safari and phones

## Phase 7: browser extension

- [x] Matching, senders, permissions, locking and saving: `apps/browser-extension/src/*.test.ts`. Access to the server:
      `apps/api/test/extension.test.ts`. The tests fail when one of fourteen rules is broken on purpose
- [x] The whole journey in real Chrome and Edge with hostile pages (frames, invisible form, similar names, events made by
      the page), and in Chrome with the permissions as shipped: 2026-12-23
- [ ] The two permission questions of the browser, answered by a person
- [ ] Tried on well-known websites
- [ ] **Independent review of the matching rules** (phase plan)

## Phase 8: sharing, files, backup, emergency access

- [x] The format for files opens what the original Google Tink wrote, and the other way round: checked with real Tink for Go,
      2026-12-23. HPKE: vectors of RFC 9180. Both in `packages/crypto/src`
- [x] Rules of the server and the web app: `apps/api/test/{files,shares,emergency}.test.ts`, `apps/web/src/lib/*.test.ts`.
      The tests fail when one of 28 rules is broken on purpose
- [x] The whole journey with two accounts and a guest in real Chrome and Edge, on a production build: 2026-12-23
- [ ] The CSV files of the other password managers: tested with files that we wrote from their documentation, not with real exports
- [ ] Firefox, Safari and phones
- [ ] Key pairs in browsers without X25519: an error is shown, and only the emergency contact is missing
- [ ] **Independent review of [SHARING_FILES_BACKUP.md](SHARING_FILES_BACKUP.md)** (part of Gate C)

## Phase 9: production candidate

- [x] Own review of all code; eleven findings fixed: [SECURITY_REVIEW.md](SECURITY_REVIEW.md)
- [x] Regression tests for them: `apps/api/test/production.test.ts`, `administration.test.tsx`
- [x] Own attack test against the production containers with TLS, and check of container rights: 2026-12-23
- [x] npm packages and system packages of the images without known holes: `pnpm audit`, `pnpm audit:images`, 2026-12-23
- [x] Load test: `pnpm --filter @vaultx/api test:load`
- [ ] The automatic checks on GitHub have passed once (first run 2026-12-24: the scan of the images failed)
- [ ] A real server with a real certificate, a real mail server, and an update from one version to the next

## Gate C: before vault data is stored

**Not met: the independent review is missing.** The vault was built in Phase 4 for test data. Until this gate
is met, a production server refuses to store items: `apps/api/test/vault.test.ts`. To open it, set
`CRYPTO_PROTOCOL_STATUS` to `v1-reviewed` in the commit that records the review here.

- [ ] A person who did not write the design has reviewed it; name and date are recorded here
- [x] The decisions D10 and D11 are made: by the owner, 2026-12-23
- [ ] Before key rotation is offered: tests show that it needs a new password. That a client refuses a
      lower key version is tested in `sync-settings.test.tsx` (D10)
- [ ] The findings of that review are closed or accepted in the threat model
- [x] Marker secrets do not appear in the traffic, database, logs or browser storage of a full session: traffic
      in `vault-store.test.ts`, logs in `apps/api/test/vault.test.ts`; database dump and browser storage
      checked by hand on 2026-12-23. Repeat the check by hand before the gate is opened
- [x] A client refuses changed KDF parameters (`account.test.tsx`), swapped and changed records
      (`vault-store.test.ts`) and unknown formats (`envelope.test.ts`) from a hostile test server. There is no
      older format yet
- [x] The warning about lost passwords is shown at registration, and must be confirmed: `account.test.tsx`

## Gate D: before real secrets are stored (Phase 9)

- [ ] Independent review of the implementation
- [ ] Penetration test by somebody else. Our own attack test (SECURITY_REVIEW.md, section 3) does not replace it
- [x] Backup and restore tested with encrypted data: 2026-12-24, [SECURITY_REVIEW.md](SECURITY_REVIEW.md), section 5
- [ ] Only after this: statements such as "zero-knowledge" in the product or the documentation

## For every change that touches secrets

- [ ] No password, key or decrypted value in logs, errors, URLs or persistent storage
- [ ] No plaintext column and no endpoint that returns decrypted data
- [ ] New ciphertext has its own purpose and context, and a test that swaps it with another record
- [ ] Decrypted websites are not sent to the server, not even for icons
- [ ] The threat model and the specification still describe the code
