# System architecture

Status: Phase 7. Sections marked **Built** exist and are tested. Sections marked **Planned** are the
design that later phases implement, and may change after the security review.

## 1. Goals, in order

1. The server cannot read vault content, even if its operator or an attacker wants it to.
2. No user data is lost or silently overwritten.
3. One person can run it on one Ubuntu server.
4. Features comparable to established password managers.

When two goals conflict, the higher one wins. For example, server-side search would help goal 4 and
is rejected because of goal 1.

## 2. System context

```mermaid
flowchart LR
  subgraph trusted["Trusted: the user's device"]
    web["Web app<br/>(Next.js in the browser)"]
    ext["Browser extension<br/>(Manifest V3)"]
    mob["Mobile app<br/>(after Phase 9)"]
  end
  subgraph server["Untrusted for secrets: the server"]
    nginx["nginx<br/>TLS, routing"]
    next["Next.js server<br/>pages, no vault data"]
    api["NestJS API"]
    pg[("PostgreSQL<br/>ciphertext and metadata")]
    redis[("Redis<br/>rate limits, jobs")]
    files[("Attachment storage<br/>ciphertext")]
  end
  hibp["Breach range API<br/>(optional)"]
  web & ext & mob -->|"HTTPS: ciphertext,<br/>authentication key"| nginx
  nginx --> next
  nginx --> api
  api --> pg & redis & files
  web & ext -.->|"first 5 hex digits of a SHA-1"| hibp
```

The **trust boundary** is the edge of the device. Plaintext, the master password and every key that
can decrypt vault data stay on the left side.

The web app has one weakness that no design removes: the server delivers its JavaScript. A
compromised server can deliver code that steals the master password. See threat T2.

## 3. Components

| Component                     | Responsibility                                                          | Must never                                               |
| ----------------------------- | ----------------------------------------------------------------------- | -------------------------------------------------------- |
| `apps/web`                    | User interface; encrypts and decrypts in the browser                    | Handle vault data in server components or route handlers |
| `apps/browser-extension`      | Autofill, capture, generator                                            | Send the vault to a content script                       |
| `apps/api`                    | Accounts, sessions, storage and sync of envelopes                       | Accept or return decrypted vault data                    |
| `packages/crypto`             | The only implementation of the protocol                                 | Be bypassed or copied                                    |
| `packages/validation`         | Zod schemas for both sides of the API                                   | Hold secrets in error messages                           |
| `packages/vault-client`       | Opening the vault, decrypted store, sync and conflicts, for all clients | Be used by the API                                       |
| `packages/api-client`         | Typed HTTP client that validates responses                              | Log request bodies                                       |
| `packages/shared-types`       | Types without runtime behaviour                                         |                                                          |
| `packages/ui`                 | Design tokens and accessible components                                 | Fetch data                                               |
| `packages/password-generator` | CSPRNG-based generation                                                 | Use `Math.random()`                                      |

[COMPONENT_ARCHITECTURE.md](COMPONENT_ARCHITECTURE.md) describes the inside of each app.

## 4. Runtime topology

**Built.** `docker-compose.yml` runs six containers on three networks, and a seventh, `mail-relay`, when
mail is set up.

```mermaid
flowchart LR
  user((Browser)) -->|"443, or 8080 locally"| nginx
  subgraph public
    nginx
  end
  subgraph edge["edge (no outside route)"]
    web["web :3000"]
    api["api :4000"]
  end
  subgraph data["data (no outside route)"]
    pg[("postgres :5432")]
    redis[("redis :6379")]
    migrate["migrate<br/>(runs once)"]
  end
  nginx -->|/api| api
  nginx -->|/| web
  api --> pg & redis
  api -->|"TLS inside"| relay["mail-relay"]
  relay --> smtp(("Mail server"))
  migrate -->|"owner role"| pg
```

- Only nginx publishes a port.
- `edge` and `data` are internal, so a compromised app container cannot call out. This also limits
  SSRF. Mail has one narrow route: the relay passes connections to the configured mail server only.
- Migrations run in a separate container as the schema owner. The API uses the role `vaultx_app`,
  which can change rows and cannot change the schema.

## 5. Main flows

### 5.1 Sign in and unlock (Built)

```mermaid
sequenceDiagram
  participant U as User
  participant C as Client
  participant S as API
  U->>C: email, master password
  C->>S: email
  S-->>C: KDF salt and parameters
  Note over C: Refuse parameters that are not in the built-in list
  Note over C: master key = Argon2id(password, salt)<br/>authentication key, wrapping key = HKDF(master key)
  C->>S: authentication key
  Note over S: Compare with the Argon2id verifier,<br/>check the second factor, rate limit
  S-->>C: session cookie, wrapped vault key
  Note over C: Unwrap the vault key.<br/>Keep it in memory only
```

For an unknown email the server returns stable fake parameters, derived by HMAC from the email, so
that the answer does not reveal which accounts exist.

### 5.2 Save an item (Built, closed in production)

```mermaid
sequenceDiagram
  participant C as Client
  participant S as API
  participant D as PostgreSQL
  Note over C: Create the UUID, encrypt with the item context<br/>as authenticated data
  C->>S: POST changes (envelopes, last known revisions, key version)
  S->>D: BEGIN, vault.revision + number of changes (locks the vault)
  alt every record is still at its revision
    S->>D: write each change with its own revision
    S-->>C: 200, new revision
  else one record changed meanwhile
    S->>D: ROLLBACK, nothing is changed
    S-->>C: 409
    Note over C: Read the new version, tell the user
  end
  C->>S: GET changes since the last known revision
  S-->>C: envelopes
```

- One request holds up to 100 changes, for example "move the items out, then delete the folder". The
  server applies all of them or none.
- The client drops all decrypted data when the vault locks. It asks for changes after unlocking,
  when the page comes to the front, and every minute while it is visible.
- **Until Gate C is met, a production server answers every change with `503 vault_closed`.** This follows
  from `CRYPTO_PROTOCOL_STATUS` in `packages/crypto` and is not a setting.
- Items in the trash are deleted for good after 7, 30, 90 or 365 days, as the user chose. The row stays
  without its ciphertext, so that other devices learn of it.

### 5.3 Sync, offline use and conflicts (Built)

Each vault has one counter, `revision`. Every change takes the next number and stamps it on the row.
A client asks for "everything above revision N". Permanent deletions leave tombstones, so a device
that was offline learns of them.

Offline use is off until the user turns it on for a device. That device then keeps the envelopes, the session with
the wrapped vault key, and a queue with one entry per changed record. Nothing in it is decrypted (T33). The master
password opens it without the server.

```mermaid
sequenceDiagram
  participant Q as Copy and queue
  participant C as Client
  participant S as API
  C->>Q: every change, encrypted, before it is sent
  loop until the queue is empty
    C->>S: GET changes since the last known revision
    S-->>C: envelopes
    Note over C: Settle each waiting change that<br/>meets a newer version
    C->>S: POST changes with the revision they are based on
    alt accepted
      C->>Q: remove from the queue
    else 409, another device was faster
      Note over C: Start the loop again
    end
  end
```

The server accepts a change only at the revision it is based on, so newer data cannot be overwritten. If an answer
is lost, the client recognises its own version in the next answer and does not take it for a conflict.

Rules when a waiting change meets a newer server version:

1. Both sides edited: the server version stays, and the offline version is saved as a second item
   marked as a conflict copy. Nothing is merged by guesswork and nothing is dropped.
2. Edited on one side, moved to trash on the other: the edit wins and the item is restored.
3. Permanently deleted on the server: the offline edit is kept as a new item with a new id.
4. Trash or permanent deletion here, but edited or restored elsewhere: the item stays.
5. Folder or tag renamed on both sides: the server's name stays, and the page shows the other name.
6. Folder or tag deleted here, but another device has put something into it: it is not deleted.
7. A change that refers to a folder or tag that is gone loses this reference. A folder that would end inside itself, or
   too deep, moves to the top level.

A conflict copy names its original inside the ciphertext (`conflictOf`). Settings, Sync shows both and lets the user
keep one or both. The version that is not kept goes to the trash.

The result depends only on the server order, not on device clocks.

- Known cost: deleting a folder encrypts its items again. A device that changed one of them offline then gets a
  conflict copy, although only the folder differs.
- Known cost: if the answer to a change was lost and another device changed the item before the next contact, both
  versions stay.
- A revoked device or ended session loses its records and wrapped key at the next contact. Its unsent changes stay,
  encrypted, until the user signs in there again. Signing out deletes everything, after a question if changes are
  waiting.
- During `pnpm dev` there is no service worker, so an open tab works offline and a reload does not.

### 5.4 Check against known leaks (Built, optional)

```mermaid
sequenceDiagram
  participant C as Client
  participant S as API
  participant P as Pwned Passwords
  Note over C: SHA-1 of each password.<br/>Keep 35 of 40 digits
  C->>S: POST breaches/ranges, up to 10 beginnings of 5 digits
  Note over S: Administrator and user must have turned it on.<br/>Nothing is logged, stored or cached
  S->>P: GET range, padded, without anything about the user
  P-->>S: all leaked fingerprints with that beginning
  S-->>C: the same lists
  Note over C: Compare here. The result stays in memory until the vault locks
```

All other checks of the security centre run in the browser without a request. The page asks the API and
not the service itself, because the CSP allows connections to this origin only, and so that the service does
not see the addresses of the users.

## 6. Decisions

| #   | Decision                                                                              | Reason                                                                                                | Rejected                                                                                                                                   |
| --- | ------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| A1  | Item category, title, website and favourite flag are inside the ciphertext            | The server has no use for them, and they reveal a lot                                                 | Plaintext `type` column for server-side filters                                                                                            |
| A2  | Search and filters run only on the client                                             | Same; a vault is small enough to index in memory                                                      | Encrypted search, which leaks access patterns                                                                                              |
| A3  | Web and API share one origin                                                          | Session cookies can be `SameSite=Strict`, no CORS                                                     | Separate `api.` host                                                                                                                       |
| A4  | Clients create the ids of vault records                                               | The id is authenticated together with the ciphertext, so it must exist before encryption              | Database-generated ids                                                                                                                     |
| A5  | Composite foreign keys `(id, vaultId)`                                                | The database itself rejects links between vaults                                                      | Checks only in application code                                                                                                            |
| A6  | `NoAction` between folder and items                                                   | A folder with items cannot be deleted by accident                                                     | `SetNull`, `Cascade`                                                                                                                       |
| A7  | Two database roles                                                                    | An injection flaw cannot change the schema                                                            | One owner role                                                                                                                             |
| A8  | Logs by allow-list                                                                    | A new sensitive field cannot leak by default; redaction lists fail open                               | `pino` redaction paths                                                                                                                     |
| A9  | Theme in a cookie, applied by the server                                              | No inline script, so the CSP needs no exception                                                       | `next-themes`                                                                                                                              |
| A10 | Packages compile to `dist` as ES modules                                              | The API runs on plain Node without a bundler                                                          | Consuming TypeScript sources                                                                                                               |
| A11 | TypeScript 6.0, Prisma 7.10                                                           | `typescript-eslint` does not support 7 yet; Prisma 8 has no matching client release                   | Latest major at any price                                                                                                                  |
| A12 | nginx serves `/api`, Next.js serves the rest                                          | API traffic does not pass through the Next.js server                                                  | Next.js as API proxy in production                                                                                                         |
| A13 | The leak check goes through the API and, in containers, a relay with one fixed target | The CSP and the closed networks stay as they are; the service does not see the users                  | Requests from the browser: needs a looser CSP. A copy of the list on the server: more than 40 GB, and the server still sees the beginnings |
| A14 | Two edits of one item become two items                                                | Nothing is lost, and no rule has to guess which password is right                                     | Last writer wins: loses a password. Merging fields: can mix the user name of one version with the password of another                      |
| A15 | The offline copy is off by default, for each device                                   | It adds a place where guesses can be tested (T33)                                                     | On everywhere: also on borrowed computers                                                                                                  |
| A16 | One route for all vault pages                                                         | Without the server Next.js can load no other page, and a reload locks the vault                       | Keeping every page in the service worker                                                                                                   |
| A17 | The extension signs in on its own and sends a token in a header                       | Cookies stay `SameSite=Strict`; the token opens only vault routes; the extension can be revoked alone | Sharing the session of the web app: needs `SameSite=None` and access to cookies                                                            |
| A18 | The extension shows nothing inside websites                                           | A page can cover or imitate what is inside it                                                         | Menus at the login fields: more convenient, and attacked in the past through invisible overlays                                            |
| A19 | Access to websites is optional and off                                                | Filling works without it, through `activeTab`                                                         | Access to all websites at installation                                                                                                     |

## 7. Cross-cutting concerns

| Concern          | State                                                                                                                         |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Configuration    | **Built.** Zod checks the environment at start. Errors name the variable, never the value                                     |
| Errors           | **Built.** One shape: `{ error: { code, message, requestId } }`. Text comes from the status code                              |
| Logging          | **Built.** JSON with id, method, path, status, duration                                                                       |
| Rate limiting    | **Built.** Counted in Redis. Limits for sign-in refuse when Redis is down                                                     |
| Security headers | **Built.** Strict CSP with nonce for pages, `default-src 'none'` for the API                                                  |
| API version      | **Built.** Prefix `/api/v1`. A breaking change gets `/api/v2`                                                                 |
| Background jobs  | **Built.** An hourly cleanup inside the API. No BullMQ: mails are sent directly, once, and a lost mail can be requested again |
| CSRF             | **Built.** `SameSite=Strict` and a check of the `Origin` header on every unsafe method                                        |

## 8. Capacity

The target is up to a few hundred users on one server. There is one API process. The API holds no
state of its own, so several can run. PostgreSQL
availability relies on backups, not on replication.

## 9. Phase plan

| Phase             | Result                                                                                   | Gate to the next phase              |
| ----------------- | ---------------------------------------------------------------------------------------- | ----------------------------------- |
| 1 Foundation      | This repository                                                                          | All apps start                      |
| 2 Cryptography    | `packages/crypto`, protocol specification, test vectors                                  | **Security review of the design**   |
| 3 Authentication  | Accounts, sessions, second factor, devices                                               | Security tests pass                 |
| 4 Vault           | Items, folders, generator, history, trash. Needs the design review before it stores data |                                     |
| 5 Security centre | Password health, breach check                                                            |                                     |
| 6 Synchronisation | Offline access, conflicts                                                                |                                     |
| 7 Extension       | Autofill and capture                                                                     | Origin-matching review              |
| 8 Advanced        | Sharing, attachments, import and export, emergency access                                |                                     |
| 9 Production      | Independent review, penetration test                                                     | Only now may real secrets be stored |
