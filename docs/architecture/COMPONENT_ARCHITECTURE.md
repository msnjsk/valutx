# Component architecture

## Package dependencies

```mermaid
flowchart TD
  web[apps/web] --> client[api-client] & ui & types[shared-types]
  ext[apps/browser-extension] --> ui & crypto
  api[apps/api] --> types
  api -. tests .-> validation
  client --> validation & types
  validation --> types
  gen[password-generator]
```

Web will also use `crypto` and `password-generator` from Phase 4. `apps/api` must not depend on
`crypto`: the server has nothing to decrypt.

## API (`apps/api`)

| Path                 | Content                                   |
| -------------------- | ----------------------------------------- |
| `src/main.ts`        | Starts the process                        |
| `src/app.setup.ts`   | HTTP configuration, shared with the tests |
| `src/config`         | Environment schema                        |
| `src/common`         | Logger, error filter                      |
| `src/infrastructure` | PostgreSQL and Redis clients              |
| `src/health`         | `GET /api/v1/health/live` and `/ready`    |

Each later module (`auth`, `vault`, `sharing` and so on) gets its own folder with a controller,
service and tests. Modules are added when they are implemented; there are no empty stubs.

## Web (`apps/web`)

- `src/proxy.ts` sets the security headers and creates the CSP nonce for each request.
- `src/lib/navigation.ts` is the single list of sections. The sidebar, the search dialog and the
  `/[section]` route all read it.
- `src/components` holds the shell. Components are server components unless they need state.
- Vault data will exist only in client components and only in memory. The TanStack Query cache must
  not be persisted.
- Zustand, React Hook Form and Zod forms are part of the chosen stack and are added with the first
  feature that needs them (Phases 3 and 4).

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
