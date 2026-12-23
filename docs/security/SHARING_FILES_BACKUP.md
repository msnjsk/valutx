# Sharing, files, backups and emergency access

Status: **approved by the owner on 2026-12-23 (D15 to D18) and built in Phase 8. Not independently reviewed**, so it is
part of Gate C. Sections 1 and 4 differ from the approved proposal in one point each, which is marked there. Envelope, context and
notation are those of [ENCRYPTION_ARCHITECTURE.md](ENCRYPTION_ARCHITECTURE.md). `HKDF(key, info)` is HKDF-SHA-512
with an empty salt and 32 bytes of output.

## 1. Sharing by link (D15)

A share is a copy of the chosen items at that moment. Later changes do not reach it.

```text
linkSecret   = 32 random bytes, only in the link:  https://server/s#<share id>.<linkSecret>
accessToken  = HKDF(linkSecret, "vaultx/v1/share/access")      the server stores its SHA-256
linkKey      = HKDF(linkSecret, "vaultx/v1/share/wrap")

without a password:  shareKey = linkKey
with a password:     passwordKey  = HKDF(Argon2id(password, own salt, standard), "vaultx/v1/share-password/key")
                     passwordAuth = HKDF(linkKey || passwordKey, "vaultx/v1/share/password-auth")
                     shareKey     = HKDF(linkKey || passwordKey, "vaultx/v1/share/combined")

payload = envelope(shareKey, purpose "share-payload", scope and record id = share id, version 1)
```

- Browsers do not send the part after `#`. The page removes it from the address bar at once.
- The server checks the token, the password (`passwordAuth`, stored like a verifier), expiry and count. It hands out the
  payload only after a click, so that a preview of the link does not use up a one-time share. Wrong passwords
  are limited and do not count as access.
- **Changed after the approval:** the proposal derived `passwordAuth` from the password alone. A server that stores its
  verifier could then have tested guesses for the password. Now `passwordAuth` needs the link as well.
- The server never learns `linkSecret`, so it cannot open a share or test passwords, not even with the whole
  database. Somebody with the link but without the password can only guess at the server.
- The list of the owner shows what was shared. Those names are in an envelope under the vault key (purpose `share-info`,
  record id = share id). Files are not shared.
- When a share ends (revoked, used, expired), the server deletes the payload.
- Limits: whoever has the complete link (and password) can read and copy the content. "One time" and expiry are kept by
  the server, not by cryptography.

## 2. Files (D16)

Each file has its own random 32-byte key, wrapped with the vault key (purpose `attachment-key`). Name, type and size
are in an envelope (`attachment-metadata`).

The content uses the published format **AES-GCM-HKDF Streaming of Google Tink**, without a change: HKDF-SHA-512, derived
key of 32 bytes, segments of 1 MiB. Each segment has its number and a mark for the last one in the nonce, so that
exchanged, missing or cut segments are noticed. It was analysed by Hoang and Shen (eprint 2020/1019). The associated data
is the context `attachment-chunk`, vault id, attachment id, version 1. The version stays 1, because a rotation wraps the file
key again and leaves the content.

The length of a file stays visible to the server. The format does not commit to its key. This is acceptable here, because the key is random and comes from an
envelope that does.

The client shows or saves a file only after the last segment was checked.

## 3. Backup file (D18)

- A password of its own, with the rule for master passwords. `Argon2id`, profile `strong`, own salt, then
  `HKDF(masterKey, "vaultx/v1/backup/wrap")`.
- That key wraps a random 32-byte file key in an envelope (purpose `backup`, scope and record id = backup id).
- The content (items, folders, tags, history, files) uses the format of section 2 with this file key and the
  context `backup-content`, backup id twice, version 1.
- The file begins with `VAULTXBK`, format version (1), number of the profile (1 `standard`, 2 `strong`), salt (16 bytes),
  backup id (16) and the wrapped file key (126). The encrypted content follows.
- Creating one needs the master password again, so that somebody at an open vault cannot take everything in one step.
- Restoring reads and checks the whole file first, and only then changes the vault.
- Salt, profile and backup id are readable at the beginning of the file. A changed one makes it unreadable, not less safe:
  the client accepts only its own list of profiles.
- The content begins with the length of the list (4 bytes, big endian) and the list as JSON. The files follow in the order
  of the list.
- Restoring adds the content to the open vault with new ids. It replaces nothing, and items that are
  there already are left out. Shares, contacts, devices and settings are not in a backup.
- The file is as strong as its password. It can be guessed offline, like T1.

There is no export in plain text.

## 4. Emergency contact (D17)

1. The contact has a VaultX account on the same server. The client of each creates a key pair (X25519) and stores the private
   key in an envelope under its own vault key (purpose `private-key`).
2. The owner enters the address of the contact. Both see the fingerprint of the contact's public key and
   compare it by telephone or in person. The owner confirms this. The verified key is stored in the owner's
   encrypted vault (purpose `emergency-contact`, record id = the entry). A contact cannot replace the key: it has to be
   removed, and everybody who named this contact has to compare again (T9).
   **Added after the approval:** the contact's device shows its code only after it has encrypted a random value for the
   public key that the server sent and opened it with its own private key. Otherwise a server could show both people the
   same false key, and their codes would agree.
3. The owner's client encrypts the vault key for this public key with **HPKE (RFC 9180)**, base mode, DHKEM(X25519,
   HKDF-SHA-256), HKDF-SHA-512, AES-256-GCM. `info` is the context `emergency-vault-key`, user id, vault id, key version. The result
   is one format byte (1), the 32 bytes of the encapsulated key and 48 bytes of ciphertext. This needs the master password again.
4. The contact asks for access. The owner gets a mail and a notification and can approve or refuse. Without an answer the server
   releases the wrapped key and the ciphertext after the waiting period (1 to 30 days).
5. The contact can read items and files and copy them. There is no request with which the contact could change something.
   Earlier passwords are not shown.

A user can be found as a contact only after agreeing to be one, which creates the key pair. The server gives the same answer
for an unknown address and for somebody who did not agree.

What this cannot do:

- The waiting period is a rule of the server. **A dishonest server together with the contact can skip it** (T10).
- After a release the contact knows the vault key. Withdrawing the access stops new data only. A new
  vault key would be needed, and rotation is not built yet.
- If nobody was named as contact before, a forgotten master password still means a lost vault.

The fingerprint is the first 120 bits of SHA-256 over a label, the user id of the contact and the public key, written as six
groups of four characters (Crockford Base32).

HPKE comes from the package [`hpke`](https://github.com/panva/hpke): no dependencies, uses Web Crypto,
tested with the vectors of the standard. **We found no independent audit of it, nor of the alternatives in JavaScript.**
Our tests check it with the vectors of RFC 9180, and the version is pinned.

## 5. CSV files

CSV files of other password managers are read on the device. Nothing of them is stored or sent, and errors name lines, not
contents. The preview shows names and usernames, never passwords. Afterwards the user is told to delete the file, which
a web page cannot do. A file that is not UTF-8 is refused, because a wrong encoding would change passwords.

## 6. Decisions

| Id  | Question                                         | Decision                                         | Rejected                                                                                                        |
| --- | ------------------------------------------------ | ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------- |
| D15 | How does the key of a share reach the recipient? | In the link after `#`, and optionally a password | Password checked by the server only: whoever has the link and the database can read it                          |
| D16 | How are large files encrypted?                   | Tink's streaming format, unchanged               | One envelope for each piece: own rules for order and end. One envelope for all: needs the whole file twice      |
| D17 | How does a contact get the vault key?            | HPKE to a key that both people compared          | Without comparing: the server could put in its own key. Splitting the key into shares: more to explain and lose |
| D18 | What protects a backup file?                     | A password of its own                            | The vault key: unreadable if the account is lost                                                                |

## 7. Sources

- [Tink, AES-GCM-HKDF Streaming](https://developers.google.com/tink/streaming-aead/aes_gcm_hkdf_streaming),
  [Hoang and Shen 2020](https://eprint.iacr.org/2020/1019)
- [RFC 9180, HPKE](https://www.rfc-editor.org/rfc/rfc9180.html)
- [Bitwarden, Send encryption](https://bitwarden.com/help/send-encryption/): key after `#`, password checked by the server only
