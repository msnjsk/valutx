# API

Base path: `/api/v1`. With `API_DOCS_ENABLED=true` the OpenAPI page is at `/api/docs`. It is off by
default and stays off in production.

| Method | Path            | Result                                                                                                              |
| ------ | --------------- | ------------------------------------------------------------------------------------------------------------------- |
| GET    | `/health/live`  | `200 {"status":"ok"}` while the process runs                                                                        |
| GET    | `/health/ready` | `200`, or `503` if PostgreSQL or Redis is down. Same body in both cases: `{"status","checks":{"database","redis"}}` |

All routes below need a session cookie, except those marked "public". Every request that changes something
needs an `Origin` header equal to `WEB_ORIGIN`. The rules are in
[AUTHENTICATION.md](../security/AUTHENTICATION.md), the exact fields in `packages/validation/src/account.ts`.

| Method        | Path                                                    | Purpose                                                                          |
| ------------- | ------------------------------------------------------- | -------------------------------------------------------------------------------- |
| POST          | `/auth/register/start`                                  | Public. Sends a mail; always the same answer                                     |
| POST          | `/auth/register/check`                                  | Public. Address that belongs to a link                                           |
| POST          | `/auth/register/finish`                                 | Public. Creates the account and signs in                                         |
| POST          | `/auth/parameters`                                      | Public. Salt and profile for an address, also for an unknown one                 |
| POST          | `/auth/login`                                           | Public. Error `second_factor_required` asks for a code                           |
| POST          | `/auth/extension/login`                                 | Public, extension only. Like `/auth/login`, with the tokens in the answer        |
| POST          | `/auth/recovery/start`, `/auth/recovery/finish`         | Public. New password with the recovery key                                       |
| GET           | `/auth/session`                                         | Account, salt, profile and wrapped vault key                                     |
| POST          | `/auth/logout`                                          | Ends the session                                                                 |
| POST          | `/account/password`                                     | New password; ends the other sessions                                            |
| PATCH         | `/account/settings`                                     | Lock time, clipboard, trash, password history, leak check                        |
| POST          | `/account/two-factor/setup`, `/enable`, `/disable`      | Second factor                                                                    |
| POST          | `/account/two-factor/recovery-codes`                    | New recovery codes; the old ones stop working                                    |
| PUT, POST     | `/account/recovery-key`, `/account/recovery-key/remove` | Create or replace, and remove                                                    |
| GET           | `/account/devices`                                      | Devices with their last sync, and open sessions                                  |
| PATCH, DELETE | `/account/devices/:id`                                  | Rename, revoke                                                                   |
| DELETE        | `/account/sessions/:id`                                 | End one session                                                                  |
| POST          | `/account/sessions/end-others`                          | End all others                                                                   |
| POST          | `/account/delete`                                       | Deletes the account with vault, files and shares. Needs the password, and a code |
| GET           | `/account/activity`                                     | The last 50 events                                                               |

## Administration

Needs the role, which only the command line gives, and a second factor. Reading only; no route can open or change a vault.

| Method | Path                     | Result                                                                                                             |
| ------ | ------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| GET    | `/admin/overview`        | Version, health, sizes, counts, settings without secrets, events and refused requests of the last day, last backup |
| GET    | `/admin/accounts?after=` | Email, role, second factor, counts and times. Each call is written to the log                                      |
| GET    | `/admin/events`          | The last events of all accounts, with network addresses. Each call is written to the log                           |

## Extension

The browser extension sends its token as `Authorization: Bearer` and no cookie. It may use only
`/auth/parameters`, `/auth/extension/login`, `/auth/session`, `/auth/logout` and `/vault/changes`; everything else
answers `403` ([AUTOFILL.md](../security/AUTOFILL.md), section 7).

## Vault

The exact fields are in `packages/validation/src/vault.ts`. The API takes and returns envelopes and never
decrypted data.

| Method | Path                                                          | Purpose                                                                                                                                         |
| ------ | ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/vault/changes?since=N`                                      | Records above revision N, oldest change first, up to 200. `more` asks for the next page. The last page is noted as the last sync of this device |
| POST   | `/vault/changes`                                              | Up to 100 changes, applied together or not at all                                                                                               |
| GET    | `/vault/items/:id/history`                                    | Earlier passwords                                                                                                                               |
| DELETE | `/vault/items/:id/history`, `/vault/items/:id/history/:entry` | Delete all, or one                                                                                                                              |

A change is `put-item`, `put-folder`, `put-tag`, `trash-item`, `restore-item`, `purge-item`,
`purge-folder` or `purge-tag`, with `expectedRevision`: 0 for a new record, otherwise the revision that the
client has seen.

| Code           | Status | Meaning                                                                                      |
| -------------- | ------ | -------------------------------------------------------------------------------------------- |
| `outdated`     | 409    | The record changed, the key version is not the current one, or a folder or tag is still used |
| `vault_full`   | 409    | More than 10,000 items, 1,000 folders or 1,000 tags                                          |
| `vault_closed` | 503    | This server stores no vault data before the review (Gate C)                                  |

A request may have 1.5 MB, one envelope about 250 KiB of content. Records that were deleted for
good do not count towards the limits.

## Files

Contract: `packages/validation/src/attachment.ts`. A file is announced, sent in segments of 1 MiB in order, and
completed. It appears in the list only then.

| Method   | Path                                     | Purpose                                            |
| -------- | ---------------------------------------- | -------------------------------------------------- |
| GET      | `/vault/attachments`                     | Encrypted descriptions, used space and limits      |
| POST     | `/vault/attachments`                     | Announce a file and reserve its space              |
| PUT, GET | `/vault/attachments/:id/segments/:index` | Send or read a segment, `application/octet-stream` |
| POST     | `/vault/attachments/:id/complete`        | Finish. Later changes are refused                  |
| DELETE   | `/vault/attachments/:id`                 | Delete                                             |

`GET /vault/history?after=ID` gives the earlier passwords of all items, for a backup.

`413 file_too_large` and `409 storage_full` name the two limits.

## Shared links

Contract: `packages/validation/src/share.ts`.

| Method    | Path               | Purpose                                                                                |
| --------- | ------------------ | -------------------------------------------------------------------------------------- |
| GET, POST | `/shares`          | Own links with their last accesses; create one                                         |
| DELETE    | `/shares/:id`      | Revoke. The content is deleted                                                         |
| POST      | `/shares/:id/look` | Public, with the access token. Whether a password is needed; does not count as opening |
| POST      | `/shares/:id/open` | Public. The encrypted content                                                          |

`share_unavailable` is the one answer for unknown, wrong, expired, revoked and used links.

## Emergency access

Contract: `packages/validation/src/emergency.ts`.

| Method       | Path                                                        | Purpose                                           |
| ------------ | ----------------------------------------------------------- | ------------------------------------------------- |
| GET          | `/emergency`                                                | Own key, contacts, and people who named this user |
| PUT, POST    | `/emergency/key`, `/emergency/key/remove`                   | Agree to be a contact, or stop                    |
| POST         | `/emergency/contacts/find`, `/emergency/contacts`           | Find somebody who agreed; name them               |
| POST, DELETE | `/emergency/contacts/:id/answer`, `/emergency/contacts/:id` | Allow, refuse or end access; remove               |
| POST         | `/emergency/owners/:id/request`, `/cancel`                  | Ask for access, or take it back                   |
| POST, GET    | `/emergency/owners/:id/open`, `/changes`, `/attachments`    | Read the vault after access was given             |

## Notifications

`GET /account/notifications` gives the last ones as types without details, `POST /account/notifications/read` marks all as read.

## Known leaks

| Method | Path               | Purpose                                                                                  |
| ------ | ------------------ | ---------------------------------------------------------------------------------------- |
| POST   | `/breaches/ranges` | Up to 10 `prefixes` of five hexadecimal digits. Returns the leaked fingerprints for each |

`403` if the user has not turned the check on (`breachCheckEnabled` in `PATCH /account/settings`), `503
breach_check_unavailable` if the administrator has not (`BREACH_CHECK_ENABLED`) or the service does not
answer. Entries with the count 0 are padding.

## Errors

Errors have this shape:

```json
{ "error": { "code": "not_found", "message": "Not Found", "requestId": "…" } }
```

`requestId` equals the `X-Request-Id` response header and appears in the server log. A client cannot
choose it. Above the rate limit the API answers `429` with a `Retry-After` header.

The contract lives in `packages/validation`. The API tests and the client check against the same
schemas.
