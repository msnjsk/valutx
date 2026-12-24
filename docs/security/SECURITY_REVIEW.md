# Our own security review before release

Date: 2026-12-23, Phase 9. **Done by the same author who wrote the code, so it is not the independent review and not the
independent penetration test that Gate C and Gate D ask for.** It finds mistakes, but not the ones that the author cannot see.

## 1. What was looked at

All code of the API, the web app, the extension and the shared packages, with the lists of OWASP ASVS and the OWASP API Security Top
10 in mind: access to foreign objects, sign-in, limits, input, configuration, inventory of routes, outgoing requests, secrets, logs. Then a
production installation in containers with TLS was attacked from outside (section 3).

## 2. What was found and fixed

| Id  | Finding                                                                                                                              | Weight  | Fixed by                                                         | Test                                            |
| --- | ------------------------------------------------------------------------------------------------------------------------------------ | ------- | ---------------------------------------------------------------- | ----------------------------------------------- |
| F1  | Deleting an upload while a part was written left a file on the disk that nothing deleted. Repeated, it fills the disk past the quota | Medium  | File work happens while the row is locked                        | `production.test.ts`                            |
| F2  | The size of all records of a vault, deleted records and ended shares were not limited                                                | Medium  | `VAULT_QUOTA_MB`, at most 500,000 rows and 1,000 shares          | `production.test.ts`                            |
| F3  | One failing step stopped the whole hourly cleanup, and so also emergency access that was due                                         | Medium  | Each step on its own; emergency access first                     | `production.test.ts`                            |
| F4  | A failed sign-in took about 16 ms longer for an address that has an account (median of 60 tries)                                     | Low     | A failed sign-in takes at least 500 ms                           | `production.test.ts`                            |
| F5  | A network could send large bodies or hold connections open before any limit of the API applied                                       | Medium  | Limits and timeouts in nginx                                     | Attack test                                     |
| F6  | Redis ran as root in its container; PostgreSQL, Redis, nginx and the relays had a writable file system and more rights than needed   | Low     | Own users, read-only, no capabilities except the listed ones     | Attack test                                     |
| F7  | nginx 1.27 gets no fixes any more                                                                                                    | Low     | nginx 1.30, and a documented monthly update                      | `pnpm audit:images`                             |
| F8  | The redirect from HTTP logged addresses with their query, the referrer and the browser                                               | Low     | The same short log format everywhere                             | Attack test                                     |
| F9  | The public health check told the exact version                                                                                       | Info    | Only on the administration page                                  | `app.test.ts`                                   |
| F10 | An account could not be deleted, although the documents said so                                                                      | Privacy | Settings, Account; and the command line for a forgotten password | `production.test.ts`, `administration.test.tsx` |
| F11 | The images contained npm and other tools that nothing uses                                                                           | Info    | Removed                                                          | Attack test                                     |

No way was found to read the vault of somebody else, to get a key or a password from the server, or to get around the session, the
second factor or the origin check.

## 3. Attack test

Against the production Compose files with TLS and a certificate made for the test, in production mode, on one computer:

- **Transport:** TLS 1.0, 1.1 and weak ciphers refused; unknown host names get no certificate; HTTP only redirects; HSTS, CSP, no framing and
  no referrer on all pages.
- **Requests from other places:** no origin, a foreign, similar, `null`, HTTP and extension origin are refused; form bodies are refused; no
  permission for other origins to read.
- **Sessions:** cookies with `__Host-`, `HttpOnly`, `Secure`, `SameSite=Strict`; a guessed and a signed-out cookie are dead; no session
  fixation; a device of another user cannot be signed out.
- **Input:** broken, deep, large and wrongly typed bodies, SQL in fields, odd paths and numbers, large headers, request smuggling: always a
  short 4xx answer without internals.
- **Guessing:** stops after ten tries, also with forged forwarding headers. A known and an unknown address give the same answer after the
  same time (510 and 511 ms).
- **Load on purpose:** of 400 requests at once 284 were refused; slow connections above 60 are refused, and the server goes on.
- **Containers:** no container can change its system or reach the internet, except the two relays, which reach one server each.
  Only nginx reaches both the outside and the apps. The app's database role cannot create, change, empty or drop tables or read files.
- **System packages:** no known hole in the five images that keep running (osv.dev, 2026-12-23). The image that applies
  migrations was left out of that scan. The first run on GitHub found holes in the images; the migration image lacked the
  update step. It has it now, and a scan on 2026-12-24 finds nothing in it. npm packages: `pnpm audit --prod` finds nothing.

89 requests and 23 checks of the containers, all as expected after the fixes. The first run found F8, and a measurement after it F4.

## 4. Load

A laptop with 12 threads that was also used for other things, so the numbers show the order of magnitude. In the
containers, through nginx and TLS:

| What                                             | Result (median)                       |
| ------------------------------------------------ | ------------------------------------- |
| Save 100 new items                               | 0.2 to 0.4 s                          |
| Read a vault of 3,000 items                      | 0.4 s (one try)                       |
| Save one item in such a vault                    | 23 ms                                 |
| Ask for news, 10 at once, vault with 9,800 items | 79 ms                                 |
| Sign in, 4 at once                               | 172 ms, most of it hashing on purpose |

With the API outside of the containers (`pnpm --filter @vaultx/api test:load`), where each question to the database took 5 ms: 20 accounts
saving at once 0.7 s, 10 sign-ins at once 1.6 s, 1 MiB of a file 0.1 s, and 120 MiB more memory after a file of 50 MiB went both ways.

Sign-in is the narrowest place: one server answers about 6 a second on this laptop, and more wait. A vault holds at most
10,000 items.

## 5. Backup and restore

Tested on 2026-12-24 with real encryption: 10,050 records, of which 200 were made by the real client functions with a password, and a file of
1.5 MB. `backup.sh`, then all containers **and volumes** were deleted, then `restore.sh` into an empty installation. Afterwards the
password still worked, all 200 entries decrypted to the original text, and the file was the same byte by byte. A
damaged backup file was refused and changed nothing. The restore took 19 seconds.

Not tested: a restore on another computer and into a newer version.

## 6. Known and accepted

- **Key rotation is not offered.** A password change protects the vault key anew but does not replace it (T25, D10).
- With open registration, many accounts together can fill the disk. Close registration when your accounts exist (T47).
- Without Redis the general limit is not applied, but sign-in and everything that can be guessed refuses.
- Files that an old backup does not know stay on the disk after a restore. They are not deleted automatically, because the same rule
  would destroy files after a restore of an older database.
- An address that does not exist shows the page of the app with status 200, not 404. It holds nothing secret.
- Everything in the threat model under "Residual".

## 7. Not tested

- Firefox, Safari, phones; a real mail server; a real certificate; real exports of other password managers.
- Many users over a real network, weeks of operation, and a full disk.
- Attacks on the hardware, the host system and Docker itself.
- The checks in `.github/workflows/ci.yml` ran on GitHub on 2026-12-24. Code and database passed, the scan of the images
  failed. They all passed with the repaired migration image (commit 1556afc).
