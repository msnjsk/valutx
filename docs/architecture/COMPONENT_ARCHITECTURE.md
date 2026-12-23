# Component architecture

## Package dependencies

```mermaid
flowchart TD
  web[apps/web] --> vault[vault-client] & client[api-client] & ui & crypto & validation & types[shared-types] & gen[password-generator]
  ext[apps/browser-extension] --> vault & client & ui & crypto & validation & gen
  api[apps/api] --> types & validation & crypto
  vault --> client & crypto & validation & types
  client --> validation & types
  validation --> types
```

The API uses `@vaultx/crypto/server` to check
authentication keys, for tokens and for the second factor. It has no key that opens a vault.

## API (`apps/api`)

| Path                 | Content                                                            |
| -------------------- | ------------------------------------------------------------------ |
| `src/main.ts`        | Starts the process                                                 |
| `src/app.setup.ts`   | HTTP configuration, shared with the tests                          |
| `src/config`         | Environment schema                                                 |
| `src/common`         | Logger, errors, `Origin` check                                     |
| `src/auth`           | Registration, sign-in, sessions, limits                            |
| `src/account`        | Password, second factor, recovery key, devices, cleanup            |
| `src/vault`          | Encrypted records, sync state, trash, history, the production lock |
| `src/files`          | Encrypted files on the disk, their limits                          |
| `src/shares`         | Shared links                                                       |
| `src/emergency`      | Emergency contacts, requests and the waiting time                  |
| `src/breaches`       | Passes five digits on to Pwned Passwords                           |
| `src/mail`           | Mails and their texts                                              |
| `src/infrastructure` | PostgreSQL and Redis clients, rate limiter                         |
| `src/health`         | `GET /api/v1/health/live` and `/ready`                             |

Each module gets its own folder with a controller,
service and tests. Modules are added when they are implemented; there are no empty stubs.

## Web (`apps/web`)

- `src/proxy.ts` sets the security headers and creates the CSP nonce for each request.
- `src/lib/navigation.ts` is the single list of sections. The sidebar, the search dialog and
  `findPage` read it. All pages of the vault are one route, `(vault)/[[...path]]`, and one client component. Moving
  between them changes the address without a request (`src/lib/navigate.tsx`), so it works offline.
- `packages/vault-client/src/vault-store.ts`, shared with the extension, is the only place that encrypts and decrypts records. It holds the open vault in
  memory, checks relations against the encrypted copy (D9), and is dropped on lock.
- `offline-copy.ts` in the same package is the encrypted copy in IndexedDB, `pending.ts` the queue of unsent changes and
  the rules for conflicts. `vault-store.ts` uses both ([SYSTEM_ARCHITECTURE.md](SYSTEM_ARCHITECTURE.md), 5.3). Tabs
  take turns with a Web Lock.
- `src/workers/service.worker.ts` becomes `public/sw.js`. It keeps the program, not data, so that the page opens
  without the server. It asks the server first, never touches `/api`, and is installed only together with an offline
  copy and only in production builds.
- `src/lib/health.ts` finds the problems and counts the score, `src/lib/breaches.ts` compares with known
  leaks, and `src/lib/vault-health.tsx` keeps both results in memory while the vault is open.
- `src/lib/files.ts`, `backup.ts`, `shares.ts` and `emergency.ts` connect the formats of `packages/crypto` with the API.
  `import-csv.ts` reads CSV files. `/s` shows a shared link and is outside the vault, for people without an account.
- `src/components/vault` holds the lists, forms, folders and the generator.
- `src/components` holds the shell. Components are server components unless they need state.
- Decrypted vault data exists only in client components and only in memory. The TanStack Query cache must
  not be persisted.
- `kdf-worker.ts` in `packages/vault-client` derives the keys. `scripts/build-worker.mjs` bundles it to
  `public/kdf-worker.js`, which has its own policy.
- `src/lib/vault.tsx` holds the session and the vault key in React state. `VaultGate` shows vault pages only
  while it is unlocked. Locking and signing out reach the other tabs.
- Zustand and React Hook Form are part of the chosen stack and are added with the first feature that needs
  them. The account forms are small and use React state.

### Design system (`packages/ui`)

Colours are CSS variables that use `light-dark()`. `<html data-theme>` selects the scheme. Components
use semantic names such as `bg-surface` and `text-ink-muted`, never raw palette colours. Interactive
parts build on Radix primitives in the style of shadcn/ui. Secrets are set in JetBrains Mono, which
separates `0`/`O` and `1`/`l`/`I`.

## Browser extension (`apps/browser-extension`)

```mermaid
flowchart LR
  popup["Popup<br/>password, lists, questions"] -->|"key, once,<br/>BroadcastChannel"| host["Hidden page<br/>holds the open vault"]
  popup <-->|"requests"| host
  sw["Service worker<br/>no key, no items"] -->|"address from the browser,<br/>typed login"| host
  cs["Script in the main frame"] -->|"form seen, login typed.<br/>No answer"| sw
  popup -->|"one login,<br/>after a click"| cs
  page["Web page<br/>untrusted"] --- cs
```

| File                                | Content                                                          |
| ----------------------------------- | ---------------------------------------------------------------- |
| `src/match.ts`                      | Which login belongs to which page                                |
| `src/messages.ts`                   | All messages with their schemas, and who may send them           |
| `src/vault-host.ts`, `offscreen.ts` | The open vault: answers, locking, logins typed on websites       |
| `src/background.ts`                 | Service worker: messages of websites, badge, script for websites |
| `src/login-form.ts`, `content.ts`   | Finding, filling and reading login fields                        |
| `src/popup`                         | Server, sign-in, unlocking, logins, generator, settings          |
| `src/storage.ts`                    | What is stored, and the check of the server address              |

The rules and their reasons are in [AUTOFILL.md](../security/AUTOFILL.md). The encryption, the store and the
derivation come from `packages/vault-client` and `packages/crypto`; the extension has none of its own.
`scripts/build-scripts.mjs` bundles the script for websites and the key derivation into one file each, Vite builds the
rest.

Edge runs the same package. Only standard `chrome.*` APIs are used.
