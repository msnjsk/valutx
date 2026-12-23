/**
 * @vaultx/crypto: the only place in the repository where cryptography may be implemented.
 * Specification: docs/security/ENCRYPTION_ARCHITECTURE.md.
 *
 * NOT INDEPENDENTLY REVIEWED. Do not store vault data with it before Gate C in
 * docs/security/SECURITY_CHECKLIST.md.
 *
 * Deriving keys from the master password is in `@vaultx/crypto/password`.
 */

/** Checked by apps to decide whether vault features may be enabled. */
export const CRYPTO_PROTOCOL_STATUS = 'v1-not-reviewed' as const;

export { ENVELOPE_OVERHEAD } from './envelope.js';
export { CryptoError, type CryptoErrorCode } from './errors.js';
export {
  createKdfSalt,
  isWeakerProfile,
  KDF_PROFILES,
  KDF_SALT_BYTES,
  kdfProfileOf,
  type Argon2idParams,
  type KdfProfile,
} from './kdf-profiles.js';
export {
  createNextVaultKey,
  createVaultKey,
  decryptRecord,
  encryptRecord,
  reencryptRecord,
  rewrapVaultKey,
  unwrapVaultKey,
  type RecordId,
  type RecordPurpose,
  type VaultKey,
  type VaultKeyId,
  type WrappingKey,
} from './keys.js';
export { MAX_PADDED_PLAINTEXT } from './padding.js';
import { createRecoveryKey as createWithRandom, type RecoveryKeys } from './recovery.js';

/** The random source is fixed here; only tests inside the package can replace it. */
export const createRecoveryKey = (): Promise<RecoveryKeys & { text: string }> => createWithRandom();
export { readRecoveryKey, type RecoveryKeys } from './recovery.js';
