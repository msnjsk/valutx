# Component architecture

## Package dependencies

```mermaid
flowchart TD
  web[apps/web] --> client[api-client] & ui & crypto & validation & types[shared-types] & gen[password-generator]
  ext[apps/browser-extension] --> ui & crypto
  api[apps/api] --> types & validation & crypto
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
| `src/breaches`       | Passes five digits on to Pwned Passwords                           |
| `src/mail`           | Mails and their texts                                              |
| `src/infrastructure` | PostgreSQL and Redis clients, rate limiter                         |
| `src/health`         | `GET /api/v1/health/live` and `/ready`                             |

Each later module (`sharing` and so on) gets its own folder with a controller,
service and tests. Modules are added when they are implemented; there are no empty stubs.

## Web (`apps/web`)

- `src/proxy.ts` sets the security headers and creates the CSP nonce for each request.
- `src/lib/navigation.ts` is the single list of sections. The sidebar, the search dialog and
  `findPage` read it. All pages of the vault are one route, `(vault)/[[...path]]`, and one client component. Moving
  between them changes the address without a request (`src/lib/navigate.tsx`), so it works offline.
- `src/lib/vault-store.ts` is the only place that encrypts and decrypts records. It holds the open vault in
  memory, checks relations against the encrypted copy (D9), and is dropped on lock.
- `src/lib/offline-copy.ts` is the encrypted copy in IndexedDB, `src/lib/pending.ts` the queue of unsent changes and
  the rules for conflicts. `vault-store.ts` uses both ([SYSTEM_ARCHITECTURE.md](SYSTEM_ARCHITECTURE.md), 5.3). Tabs
  take turns with a Web Lock.
- `src/workers/service.worker.ts` becomes `public/sw.js`. It keeps the program, not data, so that the page opens
  without the server. It asks the server first, never touches `/api`, and is installed only together with an offline
  copy and only in production builds.
- `src/lib/health.ts` finds the problems and counts the score, `src/lib/breaches.ts` compares with known
  leaks, and `src/lib/vault-health.tsx` keeps both results in memory while the vault is open.
- `src/components/vault` holds the lists, forms, folders and the generator.
- `src/components` holds the shell. Components are server components unless they need state.
- Decrypted vault data exists only in client components and only in memory. The TanStack Query cache must
  not be persisted.
- `src/workers/kdf.worker.ts` derives the keys. `scripts/build-worker.mjs` bundles it to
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
  popup["Popup<br/>(extension page)"] <-->|"runtime messages"| sw["Service worker<br/>holds the unlocked key"]
  cs["Content script<br/>(Phase 7)"] <-->|"one credential,<br/>after a user action"| sw
  page["Web page<br/>untrusted"] --- cs
```

**Built:** the popup and the service worker. The manifest requests no permissions. The worker
answers only this extension's own pages and ignores messages from tabs.

**Rules for Phase 7:**

- The service worker decides which credentials match, based on the sender's URL as reported by the
  browser and never on data in the message.
- A match requires the same scheme and the same registrable domain, using the Public Suffix List.
  HTTPS credentials are never filled into HTTP pages.
- No filling in cross-origin frames, and no filling without a user action.
- The content script receives one credential at the moment of filling, never a list with passwords.
- The master password is typed only on an extension page and is not sent in a message.

Edge runs the same package. Only standard `chrome.*` APIs are used.
