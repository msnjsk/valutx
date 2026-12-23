# Browser extension: website matching and autofill

Status: **built in Phase 7 and tested in Chrome and Edge, not independently reviewed.** Code:
`apps/browser-extension/src`. Change this document and the code together.

## 1. The rules

1. **Nothing happens without the user.** A login is filled in after the user chose it in the popup. Nothing is
   filled when a page loads, and nothing is saved without a click on "Save" or "Update".
2. **Nothing is shown inside a page.** Lists, questions and buttons are only in the popup. A page cannot
   imitate, cover or move what it does not contain.
3. **The browser says which website it is.** The address comes from the browser, never from a message.
4. **The vault decides**, and it decides again at the moment of filling, with the address at that moment.
5. **One login leaves the vault**, for one document. The script in a page never gets a list, a number of
   matches or any other answer.

## 2. Which login belongs to which page

`src/match.ts`. All of these must be true:

| Part                                                                | Rule                                                                                                                                                                              |
| ------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Scheme                                                              | The same. A login for `https` is never used on `http`, nor the other way round. A saved address without a scheme counts as `https`                                                |
| Port                                                                | The same                                                                                                                                                                          |
| Host                                                                | The same, or the same registered domain by the Public Suffix List, private part included. So `login.example.com` fits `example.com`, but `a.github.io` does not fit `b.github.io` |
| No registered domain: IP address, `localhost`, an ending on no list | Only exactly the same host                                                                                                                                                        |
| Never                                                               | Hosts with a final dot, `file:`, `data:`, pages of the browser                                                                                                                    |

Logins for exactly this host come first, and the list shows the saved website. The list of public suffixes is part of
the package `tldts` and is as old as the installed version.

## 3. Filling

1. Opening the popup gives the extension access to this one tab (`activeTab`).
2. The popup puts the script into the **main frame** and gets the id of the document. Frames are never filled, not
   even those of the same website.
3. The popup asks the vault for the chosen login with the current address of the tab. The vault checks section 2 again.
4. The login goes to that document id only. If the page has changed since, it reaches nobody.
5. The script compares the origin once more and fills only fields that the user can see. It leaves out hidden,
   transparent, tiny and disabled fields, fields for new passwords, and forms that would send to `http`.

A login in several steps needs a click for each step. The page can read what was filled in, like anything typed.

## 4. Saving

The script reads the fields when the user sends a form: click, Enter, or a genuine sending just after a user action.
The service worker takes the address from the browser and passes everything to the open vault. There it waits **in memory
for ten minutes**, and ends with the tab, a "Not now", or the lock. If the vault is locked or does not store
items, nothing is kept.

A page can type something itself and so cause a question. The question names the real website, and an update
can only concern a login of that website. The former password goes into the history.

The script does not run in the web vault, where the master password is typed: its address is left out, the page is
recognised by its name (`application-name`), and the service worker drops messages from that address.

## 5. Permissions

| Permission              | Reason                                                                     |
| ----------------------- | -------------------------------------------------------------------------- |
| `activeTab`             | Address of the current page and filling, only after the popup was opened   |
| `scripting`             | Puts the script into this page                                             |
| `storage`               | Server address, email address, tokens (section 6)                          |
| `offscreen`             | The hidden page that holds the open vault and empties the clipboard        |
| `clipboardWrite`        | Emptying the clipboard while the popup is closed                           |
| Own server, asked for   | Requests to this server. The browser grants it for the host with all ports |
| All websites, asked for | **Off by default.** "Notice logins on websites": badge and offers to save  |

There is no access to any website after the installation. No file of the extension is accessible to websites, and
private windows are not supported. `src/manifest.test.ts` fails when a permission is added.

## 6. Keys and storage

- The master password is typed in the popup and goes to a worker for the derivation, which then ends. It is in no
  extension message.
- The popup opens the vault key and hands it to a hidden page (`offscreen.html`) as a `CryptoKey` that cannot be
  exported. This uses a `BroadcastChannel`, which only pages of the extension can reach. Extension messages are text
  and could carry only a readable key.
- The hidden page holds key and decrypted items in memory. The service worker cannot, because the browser stops it after
  half a minute. **Locking closes the page.** Locking happens by hand, after the lock time of the account without use of
  the popup, on sign-out, and when the server ends the session. Websites do not extend the time.
- On the disk: server address, email address, ids of the five logins used last, and the device token, which signs nobody
  in. In memory until the browser closes: the session token. Scripts in websites cannot read either storage.
- There is no offline copy in the extension.

## 7. Access to the server

The extension has a sign-in of its own (`POST /auth/extension/login`) and is a device of its own, which can be
revoked. It gets its tokens in the answer and sends the session token in the `Authorization` header, because
cookies with `SameSite=Strict` do not work for it, and loosening them would weaken the web app.

- The server accepts only the extension ids in `EXTENSION_IDS`. By default this is the one that follows from the public
  key in the manifest. A program that is not a browser can send any origin, so this is no secret. It keeps other
  extensions and websites out, not attackers who already have a token.
- The token opens only the routes for reading and changing records, for the session and for signing out. It cannot change
  the password, the second factor, devices or settings.
- A cookie is not accepted as a token, nor the other way round.

## 8. Known limits

- A website that was taken over gets the login that the user fills in there (T18).
- Whoever controls one part of a registered domain can receive logins of the other parts, if the user chooses them.
- An extension with access to all websites can read what is filled in or typed. No extension can prevent this.
- `'wasm-unsafe-eval'` applies to all pages of the extension, because the manifest has one policy for all.
- A program that runs as the same user can read the memory of the browser.
- Not supported: login fields in frames, sign-in with HTTP Basic, passkeys, filling in one-time codes (they can be
  copied).
- A code change in the extension reaches users with an update of the extension, not from the server. This helps against T2.
  It is not signed or published in a store yet.
