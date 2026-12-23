# VaultX

Self-hosted password manager. Security and data integrity come before speed. Read
`docs/architecture/SYSTEM_ARCHITECTURE.md` and `docs/security/THREAT_MODEL.md` before design changes.

**Current state: Phases 1 and 2 done. No accounts or vault storage exist.** `packages/crypto` implements
`docs/security/ENCRYPTION_ARCHITECTURE.md`; change the two together, and give any format change a new
suite number. Store no vault data before Gate C in `docs/security/SECURITY_CHECKLIST.md` (independent
design review). Work one phase at a time, when asked.

## Commands

`pnpm setup:dev` · `pnpm dev` · `pnpm lint` · `pnpm typecheck` · `pnpm test` ·
`pnpm test:integration` (needs the dev database) · `pnpm db:migrate --name <name>`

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

- Import `@vaultx/crypto/password` only in the key derivation worker; it loads WebAssembly.
- TypeScript strict, ES modules. Relative imports end in `.js` in `packages/*` and `apps/api`.
- API injection uses explicit `@Inject(Token)`; tests run through a transform without type metadata.
- Logs are an allow-list (`apps/api/src/common/logger.ts`). Do not log request objects.
- Vault record ids come from the client. Relations inside a vault use composite keys with `vaultId`.
- A schema change needs a migration and an update of `docs/database/DATABASE_SCHEMA.md`.
- New sections go into `apps/web/src/lib/navigation.ts`. Use the colour tokens of `packages/ui`.
- A security feature counts as done only when it has a test.
