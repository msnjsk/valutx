# API

Base path: `/api/v1`. With `API_DOCS_ENABLED=true` the OpenAPI page is at `/api/docs`. It is off by
default and stays off in production.

| Method | Path            | Result                                                                                                                        |
| ------ | --------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/health/live`  | `200 {"status":"ok"}` while the process runs                                                                                  |
| GET    | `/health/ready` | `200`, or `503` if PostgreSQL or Redis is down. Same body in both cases: `{"status","version","checks":{"database","redis"}}` |

All other errors have this shape:

```json
{ "error": { "code": "not_found", "message": "Not Found", "requestId": "…" } }
```

`requestId` equals the `X-Request-Id` response header and appears in the server log. A client cannot
choose it. Above the rate limit the API answers `429` with a `Retry-After` header.

The contract lives in `packages/validation`. The API tests and the client check against the same
schemas.
