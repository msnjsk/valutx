# VaultX

Self-hosted password manager. Security and data integrity come before speed. Read
`docs/architecture/SYSTEM_ARCHITECTURE.md` and `docs/security/THREAT_MODEL.md` before design changes.

**Current state: Phases 1 to 9 done: a production candidate. The vault works in development, for test data only. A production
server refuses to store items (`apps/api/src/vault/storage.ts`) until Gate C is met; never loosen that.** Rules for accounts are in
`docs/security/AUTHENTICATION.md`; change it together with the code. `packages/crypto` implements
`docs/security/ENCRYPTION_ARCHITECTURE.md`; change the two together, and give any format change a new
suite number. Store no real vault data before Gate C in `docs/security/SECURITY_CHECKLIST.md` (independent
design review). Work one phase at a time, when asked.

## Commands

`pnpm setup:dev` · `pnpm dev` · `pnpm lint` · `pnpm typecheck` · `pnpm test` ·
`pnpm test:integration` (needs the dev database) · `pnpm audit` · `pnpm audit:images` ·
`pnpm --filter @vaultx/api test:load` · `pnpm db:migrate --name <name>`

Packages are consumed from `dist`. After changing one, run `pnpm build:packages` or keep `pnpm dev`
running.

## Never

- Implement cryptography outside `packages/crypto`, invent a construction, or add a stub that only
  looks like encryption. If a cryptographic question is open, add it to the threat model and ask.
- Send, log or persist the master password, keys or decrypted vault data. That includes
  `localStorage`, a persisted query cache, URLs and error messages.
- Add a plaintext column for vault content, or an endpoint that returns decrypted data.
- Use `Math.random()`, `any`, `dangerouslySetInnerHTML`, or loosen the CSP to make something work.
- Call the product zero-knowledge or production-ready before an independent review.
- Show invented numbers or sample credentials in the interface.

## Conventions

- Decrypted records live only in `packages/vault-client/src/vault-store.ts` and in React state below it. What is
  inside a record is defined in `packages/validation/src/item-content.ts`, which the API must not use.
- The offline copy (`packages/vault-client/src/offline-copy.ts`, IndexedDB) holds envelopes and the wrapped key only, and only
  where the user turned it on. What happens to a change that meets a newer version is decided in `pending.ts` and
  `vault-store.ts`, by the server's order and never by a clock.
- Inside the vault use `VaultLink` and `goTo` (`lib/navigate.tsx`), not `next/link` or the router: those ask the
  server, and offline they reload the page, which locks the vault. All vault pages are one route.
- The service worker (`src/workers/service.worker.ts`) must never touch `/api`. It runs in production builds only.
- The security centre computes everything in the browser (`apps/web/src/lib/health.ts`). For the leak check
  only five digits of a fingerprint may leave it, after consent (T31); never log, store or cache them.
- Import `@vaultx/crypto/password` only in the key derivation worker; it loads WebAssembly. Import
  `@vaultx/crypto/server` only in the API. Needs Node.js 24.7 or later.
- Sharing, files, backups and emergency contacts follow `docs/security/SHARING_FILES_BACKUP.md`; change it together with the code.
  The secret of a shared link stays after `#` and must reach no request, log or storage. Nothing may ever be encrypted
  with the key of a released vault. Show or use a file only after its last segment was checked.
- Notifications and mails never name an item, and hold only a type (`packages/validation/src/notification.ts`).
- `packages/vault-client` is shared by the web app and the extension. Keep what both need there, never copy it.
- The rules of the extension are in `docs/security/AUTOFILL.md`; change it together with the code. Show nothing inside
  websites, answer them nothing, and add no permission without a decision. Its vault lives in `offscreen.html`.
- The administration (`apps/api/src/admin`) only reads, and must never import the vault, file or share services. The role
  comes from `admin-cli.ts` only, and needs a second factor.
- Work on a file of the disk happens while its row is locked (`FilesService.whileOpen`), so that no file is left behind.
- The extension may use only API routes marked `@ExtensionAllowed()`.
- Every API route needs a session unless it is marked `@Public()`. Use `127.0.0.1`, not `localhost`.
- TypeScript strict, ES modules. Relative imports end in `.js` in `packages/*` and `apps/api`.
- API injection uses explicit `@Inject(Token)`; tests run through a transform without type metadata.
- Logs are an allow-list (`apps/api/src/common/logger.ts`). Do not log request objects.
- Vault record ids come from the client. Relations inside a vault use composite keys with `vaultId`.
- A schema change needs a migration and an update of `docs/database/DATABASE_SCHEMA.md`.
- New sections go into `apps/web/src/lib/navigation.ts`. Use the colour tokens of `packages/ui`.
- A security feature counts as done only when it has a test.
