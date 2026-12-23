# VaultX mobile

There is no code here yet. The React Native app starts after the encryption and sync protocols are
stable. This file records what the rest of the repository must respect so that it can be built.

- **One protocol, two implementations.** The app will implement the protocol specified in
  `docs/security/`, using native Argon2id and AES-GCM. It will not run the browser code. Phase 2
  therefore has to publish test vectors as JSON that both implementations must pass.
- **No web compromises.** If a primitive is awkward on mobile, the mobile side adapts.
- **Reusable as is:** `shared-types`, `validation`, `api-client` and `password-generator`. They use
  no DOM API beyond `fetch`, `AbortSignal.timeout` and `crypto.getRandomValues`, which React Native
  needs polyfills for. `ui` is web only; its colour tokens can be ported.
- **Key storage:** an unlocked key may be kept only in Keychain or Android Keystore, behind
  biometrics.
- **Autofill** uses the iOS Credential Provider and Android Autofill services, under the same
  origin-matching rules as the extension.
