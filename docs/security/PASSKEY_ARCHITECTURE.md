# Passkeys: proposed architecture

Status: **proposal. Not approved, not built.** It touches how the vault is opened, so it needs the
owner's decision (D12) and a review before any code is written.

## 1. Two different uses

| Use                                       | What it replaces       | Can it open the vault?               |
| ----------------------------------------- | ---------------------- | ------------------------------------ |
| **A. Second factor**                      | The TOTP code          | No. The master password is needed    |
| **B. Unlock without the master password** | Master password + code | Yes, with the WebAuthn PRF extension |

A normal passkey signature proves who the user is. It gives no secret from which a key can be derived.
An interface that offers "sign in with a passkey" and then asks for the master password must say so.

**Proposal:** build A first. It adds no new way to open a vault and no new vault cryptography. Decide on B
after the independent review.

## 2. Use A: second factor

- Library: `@simplewebauthn/server` and `@simplewebauthn/browser`, to be checked again when it is built.
  VaultX must not parse or verify WebAuthn messages with its own code.
- Relying party id: the host name of `WEB_ORIGIN`. Passkeys do not work after a change of the host name,
  so TOTP or recovery codes must stay possible.
- Registration needs the password again, like every change of the second factor (AUTHENTICATION.md,
  section 5). Attestation is not requested: it identifies device models and VaultX has no use for it.
- The server creates each challenge with 32 random bytes, stores it in Redis for 5 minutes, ties it to the
  account and the purpose, and removes it at the first use.
- User verification is `preferred`, because the master password is already the other factor.
- The challenge for sign-in is given only after a correct password. This does not reveal who has passkeys.
- A signature counter that decreases is written to the activity list and does not block, because synced
  passkeys report zero.

New table `PasskeyCredential`: `id`, `userId`, `credentialId` (unique), `publicKey`, `signCount`,
`transports`, `name`, `backedUp`, `createdAt`, `lastUsedAt`. All of it is metadata that the server can read.

## 3. Use B: unlock with PRF

The PRF extension returns 32 bytes that depend on the passkey and an input. They could be the input key of
an HKDF that gives a wrapping key, as with the recovery key (RECOVERY_MODEL.md, section 2). Each passkey
would have its own wrapped copy of the vault key.

Open questions. None of them is decided here:

1. Synced passkeys: the provider's account then becomes a way into the vault. Is that acceptable, or only
   for passkeys that stay on one device?
2. Must user verification be `required`? Without it, possession alone opens the vault.
3. Which input does the PRF get, and who chooses it? A hostile server must not be able to use one VaultX
   server's value on another (compare T28).
4. The page that the server delivers receives the PRF output (T2). Is this worse than with a password? The
   output cannot be changed like a password; the passkey has to be removed.
5. After a vault key rotation all copies are invalid. Every passkey would have to be used again.
6. Which browsers and authenticators support it at that time? This was not tested.

## 4. Tests before use A counts as done

Wrong origin, wrong relying party id, wrong challenge, used challenge, expired challenge, challenge of
another account, passkey of another account, removed passkey, and a sign-in that skips the password.
