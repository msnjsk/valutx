# Development guide

Needs Node.js 24.7 or later, pnpm 10 and Docker.

```sh
pnpm install
pnpm setup:dev # creates .env, starts PostgreSQL and Redis, builds packages, applies migrations
pnpm dev       # web on http://127.0.0.1:3100, API on :4100, extension build in watch mode
```

| Task                                   | Command                                            |
| -------------------------------------- | -------------------------------------------------- |
| All static checks                      | `pnpm lint && pnpm typecheck && pnpm format:check` |
| Unit tests                             | `pnpm test`                                        |
| Database tests (need the dev database) | `pnpm test:integration`                            |
| New migration after a schema change    | `pnpm db:migrate --name <name>`                    |
| Known vulnerabilities                  | `pnpm audit --prod`                                |
| Stop PostgreSQL and Redis              | `pnpm infra:down`                                  |

**Address:** use `127.0.0.1`, not `localhost`. The API refuses changes from any other origin. In development the web app sends
visitors of `localhost:3100` to the right address.

**Mails:** without `SMTP_HOST` they are written to `.dev-mail`. Open the newest file for the
confirmation link.

**Attachments:** they are in `.dev-files`, encrypted.

**After an update:** run `pnpm setup:dev` again. It adds new settings to `.env` and applies migrations.

**Offline use:** `pnpm dev` has no service worker. An open tab goes on without the server, but a reload needs it. To
test a reload, use a production build.

**API documentation:** <http://127.0.0.1:4100/api/docs>

**Extension:** open `chrome://extensions`, enable developer mode, choose "Load unpacked" and select
`apps/browser-extension/dist`. In Edge it is `edge://extensions`. The server address is `http://127.0.0.1:3100`. After a
change, press the reload button there and load open websites again. The id is always the same, because the manifest has a
public key. An extension with another id needs an entry in `EXTENSION_IDS`.

**Ports:** 3100 web, 4100 API, 55432 PostgreSQL, 56379 Redis. They avoid the usual defaults on purpose.
Windows lets two programs listen on the same port when one uses `0.0.0.0` and the other `127.0.0.1`,
without an error, and then sends local requests to the second one. To change the API port, edit
`API_PORT` in `.env` and the rewrite in `apps/web/next.config.ts`. Change the database ports in `.env`
before the first start, together with the URLs.

**A dependency is refused with `NO_MATURE_MATCHING_VERSION`:** the release is less than 24 hours old.
Use the previous version. Do not switch the rule off.

Rules for contributors are in [CLAUDE.md](../../CLAUDE.md).
