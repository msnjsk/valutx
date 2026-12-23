# API

Base path: `/api/v1`. With `API_DOCS_ENABLED=true` the OpenAPI page is at `/api/docs`. It is off by
default and stays off in production.

| Method | Path            | Result                                                                                                                        |
| ------ | --------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/health/live`  | `200 {"status":"ok"}` while the process runs                                                                                  |
| GET    | `/health/ready` | `200`, or `503` if PostgreSQL or Redis is down. Same body in both cases: `{"status","version","checks":{"database","redis"}}` |

All routes below need a session cookie, except those marked "public". Every request that changes something
needs an `Origin` header equal to `WEB_ORIGIN`. The rules are in
[AUTHENTICATION.md](../security/AUTHENTICATION.md), the exact fields in `packages/validation/src/account.ts`.

| Method        | Path                                                    | Purpose                                                          |
| ------------- | ------------------------------------------------------- | ---------------------------------------------------------------- |
| POST          | `/auth/register/start`                                  | Public. Sends a mail; always the same answer                     |
| POST          | `/auth/register/check`                                  | Public. Address that belongs to a link                           |
| POST          | `/auth/register/finish`                                 | Public. Creates the account and signs in                         |
| POST          | `/auth/parameters`                                      | Public. Salt and profile for an address, also for an unknown one |
| POST          | `/auth/login`                                           | Public. Error `second_factor_required` asks for a code           |
| POST          | `/auth/recovery/start`, `/auth/recovery/finish`         | Public. New password with the recovery key                       |
| GET           | `/auth/session`                                         | Account, salt, profile and wrapped vault key                     |
| POST          | `/auth/logout`                                          | Ends the session                                                 |
| POST          | `/account/password`                                     | New password; ends the other sessions                            |
| PATCH         | `/account/settings`                                     | Lock time                                                        |
| POST          | `/account/two-factor/setup`, `/enable`, `/disable`      | Second factor                                                    |
| POST          | `/account/two-factor/recovery-codes`                    | New recovery codes; the old ones stop working                    |
| PUT, POST     | `/account/recovery-key`, `/account/recovery-key/remove` | Create or replace, and remove                                    |
| GET           | `/account/devices`                                      | Devices and open sessions                                        |
| PATCH, DELETE | `/account/devices/:id`                                  | Rename, revoke                                                   |
| DELETE        | `/account/sessions/:id`                                 | End one session                                                  |
| POST          | `/account/sessions/end-others`                          | End all others                                                   |
| GET           | `/account/activity`                                     | The last 50 events                                               |

Errors have this shape:

```json
{ "error": { "code": "not_found", "message": "Not Found", "requestId": "…" } }
```

`requestId` equals the `X-Request-Id` response header and appears in the server log. A client cannot
choose it. Above the rate limit the API answers `429` with a `Retry-After` header.

The contract lives in `packages/validation`. The API tests and the client check against the same
schemas.
