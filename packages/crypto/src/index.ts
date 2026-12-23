/**
 * @vaultx/crypto: the only place in the repository where cryptography may be implemented.
 * Specification: docs/security/ENCRYPTION_ARCHITECTURE.md.
 *
 * NOT INDEPENDENTLY REVIEWED. Do not store vault data with it before Gate C in
 * docs/security/SECURITY_CHECKLIST.md.
 *
 * Deriving keys from the master password is in `@vaultx/crypto/password`.
 */

/**
 * The API stores vault data in production only when this says "reviewed". Change it only together with
 * the entry about the review in Gate C.
 */
export const CRYPTO_PROTOCOL_STATUS: 'v1-not-reviewed' | 'v1-reviewed' = 'v1-not-reviewed';

export { breachFingerprint } from './breach.js';
export { ENVELOPE_OVERHEAD } from './envelope.js';
export {
  CONTACT_ENVELOPE_BYTES,
  contactFingerprint,
  createContactKeys,
  openAsContact,
  ownContactFingerprint,
  wrapForContact,
  type ContactKeys,
} from './contact.js';
export { CryptoError, type CryptoErrorCode } from './errors.js';
export {
  createAttachmentKey,
  createBackupFileKey,
  decryptFile,
  openAttachmentKey,
  openBackupFileKey,
  sealedFileSize,
  SEGMENT_BYTES,
  type BackupKey,
  type FileKey,
  type ReadBytes,
} from './files.js';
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
export { currentTotpCode, readTotpKey } from './totp.js';
export {
  decryptShare,
  encryptShare,
  readShareLink,
  shareKeys,
  type ShareKey,
  type ShareLink,
} from './share.js';
import { encryptFile as encryptWithRandom, type FileKey, type ReadBytes } from './files.js';
import { createLink, type ShareLink } from './share.js';
import { createRecoveryKey as createWithRandom, type RecoveryKeys } from './recovery.js';

/** The random source is fixed here; only tests inside the package can replace it. */
export const createRecoveryKey = (): Promise<RecoveryKeys & { text: string }> => createWithRandom();
export const encryptFile = (
  file: FileKey,
  size: number,
  read: ReadBytes,
): AsyncGenerator<Uint8Array<ArrayBuffer>, void> => encryptWithRandom(file, size, read);
export const createShareLink = (): Promise<ShareLink> => createLink();
export { readRecoveryKey, type RecoveryKeys } from './recovery.js';
