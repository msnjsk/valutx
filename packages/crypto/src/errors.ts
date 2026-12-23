export type CryptoErrorCode =
  /** An argument has the wrong form, for example an id that is not a UUID. */
  | 'invalid-input'
  /** The KDF parameters or salt from the server are not on the list. Do not continue sign-in. */
  | 'unsupported-kdf'
  /** Too short to be an envelope, or an unknown version or suite. */
  | 'unsupported-envelope'
  /** Wrong key, wrong context or changed data. The cause is deliberately not distinguished. */
  | 'decryption-failed'
  | 'invalid-recovery-key'
  /** No Web Crypto (page without HTTPS) or no WebAssembly (blocked by the CSP). */
  | 'unavailable';

/** Messages are fixed texts. They must never contain input, keys or record data. */
const MESSAGES: Record<CryptoErrorCode, string> = {
  'invalid-input': 'Invalid input for a cryptographic operation.',
  'unsupported-kdf': 'The key derivation parameters are not accepted.',
  'unsupported-envelope': 'The encrypted data has an unsupported format.',
  'decryption-failed': 'The data could not be decrypted.',
  'invalid-recovery-key': 'The recovery key is not valid.',
  unavailable: 'Cryptography is not available in this environment.',
};

export class CryptoError extends Error {
  readonly code: CryptoErrorCode;

  constructor(code: CryptoErrorCode) {
    // No `cause`: error reporters would print it.
    super(MESSAGES[code]);
    this.name = 'CryptoError';
    this.code = code;
  }
}
