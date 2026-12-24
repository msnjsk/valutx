# Accounts and sign-in

Status: **built in Phase 3 and tested, not independently reviewed.** Code: `apps/api/src/auth` and
`apps/api/src/account`. Formats and keys are in [ENCRYPTION_ARCHITECTURE.md](ENCRYPTION_ARCHITECTURE.md)
and [KEY_MANAGEMENT.md](KEY_MANAGEMENT.md).

Signing in and opening the vault are separate. The server decides who may have the ciphertext. Only the
master password or the recovery key opens it. The second factor protects the account, not the vault: it
does not help against somebody who has stolen the database.

## 1. Registration

1. The user enters an email address. The answer is always the same. The mail says either "confirm" or
   "you already have an account".
2. The link works once, for one hour, and a new link replaces the old one. Its token is in the fragment,
   which browsers do not send, and the page removes it from the address bar at once.
3. The client creates all ids and keys and finishes the registration ([KEY_MANAGEMENT.md](KEY_MANAGEMENT.md),
   section 2). The account exists only from this moment.

Anyone who can receive mail can register; `REGISTRATION_ENABLED=false` stops new accounts. The client asks
for at least 12 characters and an estimate of at least 10^12 guesses. **The server cannot check the
strength of a password**, because it never sees one.

## 2. Sign-in

The client gets salt and profile, refuses a profile outside its list, and sends the authentication key. A
wrong password, an unknown address and a suspended account get the same answer. The server asks for a
code only after a correct password.

## 3. Sessions and devices

| Rule         | Value                                                                                                                                                  |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Token        | 256 random bits; the database has the SHA-256 hash                                                                                                     |
| Cookie       | `HttpOnly`, `SameSite=Strict`, no domain; with HTTPS also `Secure` and the prefix `__Host-`                                                            |
| Lifetime     | 30 days, or 7 days without use                                                                                                                         |
| New token    | At every sign-in, after a password change and after turning on the second factor                                                                       |
| Checked      | For every request: expiry, revoked session or device, account status, version of the password                                                          |
| Ends         | Sign-out, revoked device, or "end session". A password change or a new second factor ends all other sessions. Use of the recovery key ends all of them |
| Other origin | Every changing request needs an `Origin` header equal to `WEB_ORIGIN`; on the routes for the extension, its origin from `EXTENSION_IDS`                |

A second cookie identifies the device for a year. It signs nobody in. It avoids a "new device" mail each
time, and gives the owner a separate counter for wrong passwords (section 6). A revoked device must sign in
again as a new one.

A device with an offline copy can open it without a session, because no server is asked. Revoking a device or ending
its session stops sync at once, but the copy is deleted only when the device next reaches the server. A device
that stays offline keeps it (T24). Signing out without the server deletes the copy at once and ends the session at the
next contact; until then the session is still valid on the server.

The browser extension is a device of its own, with a token in a header and access to the vault routes only
([AUTOFILL.md](AUTOFILL.md), section 7). Its session token is kept in memory and ends with the browser.

A browser on the same computer account can copy cookies. VaultX does not bind sessions to a device key.

## 4. Second factor

TOTP (RFC 6238): SHA-1, 6 digits, 30 seconds, one step of tolerance on both sides. SHA-1 is what
authenticator apps support, and its known weakness, collisions, does not matter for HMAC. Each code works
once. The secret is encrypted with `TOTP_ENCRYPTION_KEY`, which only the server has, and is shown once.

There are ten recovery codes of 80 random bits. Each works once; the database has only hashes. They
replace a TOTP code and open no vault.

A user can trust a device for 30 days, which skips the code there. A password change, a new second factor
and the use of the recovery key withdraw this trust.

## 5. Changes that need the password again

An open session is not enough to change the password, delete the account, turn the second factor on or off, create recovery
codes, create or remove the recovery key, become an emergency contact or stop, name a contact, or give a contact access at
once. Refusing access needs only a session, because it has to be quick and does no harm. The others need the authentication key, and a code if the second
factor is on. Each change sends a mail and is listed under Settings, Sessions.

## 6. Limits

| Attempt                             | Limit                 | Reason                                                                                                                          |
| ----------------------------------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Salt and profile                    | 60 in 15 min, network | Twice the sign-in limit, because each sign-in asks once                                                                         |
| Sign-in                             | 30 in 15 min, network | An office shares one address                                                                                                    |
| Sign-in                             | 10 in 15 min, account | Under 1000 guesses a day. Known devices count separately, so a stranger cannot lock the owner out. A success resets the counter |
| Code                                | 5 in 15 min, account  | 3 of 10^6 codes are valid at a time: about 0.15 % a day, and only for somebody who has the password                             |
| Password check in a session         | 10 in 15 min, account | Stops guessing with a stolen session                                                                                            |
| Registration                        | 10 in 1 h, network    | Limits unwanted mail                                                                                                            |
| Registration                        | 3 in 1 h, address     | Limits unwanted mail to one person                                                                                              |
| Confirmation link, end of recovery  | 30 in 15 min, network | The tokens cannot be guessed; this limits load                                                                                  |
| Recovery key                        | 10 in 1 h, network    | The key cannot be guessed; this limits load                                                                                     |
| Check against known leaks           | 1000 in 1 h, account  | Enough for 10,000 passwords; the server is no open way to that service                                                          |
| Looking at and opening shared links | 60 in 15 min, network | The secret cannot be guessed; this limits load                                                                                  |
| Password of a shared link           | 10 in 1 h, link       | Counts only for somebody with the link. A success resets it                                                                     |
| Finding an emergency contact        | 20 in 1 h, account    | Shows only who agreed to be a contact                                                                                           |
| Asking for emergency access         | 3 in 24 h, contact    | Limits unwanted mail                                                                                                            |
| All requests                        | 120 in 1 min, network | `RATE_LIMIT_PER_MINUTE`                                                                                                         |

A network is one IPv4 address or an IPv6 /64. Redis stores keyed hashes, not addresses. If Redis is down,
the general limit is not applied, but **sign-in and the other limits in this table refuse** (503).

These limits do not stop somebody with many networks who tries one common password for many accounts. The
strength rule and the second factor help against that.

## 7. What the server stores

Activity (event, time, IP address, device) is kept for 180 days, ended sessions for 30 days. An hourly job
in the API deletes older rows. It also gives emergency access that is due, empties shares that have expired, and deletes uploads that were not finished
in 24 hours, ended shares after 30 days and notifications after 90 days. A notification holds only its type. Mails contain no password, key or code, except the confirmation link.

Deleting an account removes the vault, files, shares, sessions and devices at once and cannot be undone; the events stay without
the user until they expire. Whoever named this person as an emergency contact gets a mail.

An administrator sees counts, email addresses and events, never content (`apps/api/src/admin`). The role comes from the command
line only, and it is checked in the database at each request, together with the second factor. Looking at the lists of accounts and events is
an event of its own.

## 8. Known limits

- A failed sign-in takes at least half a second, so that the time does not show whether the account exists. On a server so
  busy that the work takes longer, a small difference can be measured. An account with the `strong` profile is recognisable (T15).
- The server sees the authentication key for a moment. A hostile server can use it for sign-in and to test
  guesses, but not to open the vault (T28 and D1).
- An administrator with access to the database can remove a second factor, suspend an account or read its
  activity. The vault stays encrypted.
- Mails are sent once. If the mail server is down, the mail is lost, and the log says so.
- Without `TOTP_ENCRYPTION_KEY`, nobody with a second factor can sign in with an app after a restore.
  Recovery codes still work.
- Passkeys are a design only: [PASSKEY_ARCHITECTURE.md](PASSKEY_ARCHITECTURE.md).
