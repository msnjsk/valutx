/**
 * Vault keys: creation, wrapping, rotation, and encryption of records.
 * Raw vault key bytes never leave this file; callers get non-extractable keys.
 */
import { envelopes, MAX_KEY_VERSION, type EnvelopeContext } from './envelope.js';
import { CryptoError } from './errors.js';
import {
  hkdf,
  importHkdfKey,
  KEY_BYTES,
  systemRandomBytes,
  utf8,
  wipe,
  type Bytes,
} from './primitives.js';

const WRAPPING_PURPOSES = { password: 'vault-key', recovery: 'recovery-vault-key' } as const;

/** Derived from the master password or the recovery key. Can only wrap vault keys. */
export interface WrappingKey {
  readonly origin: keyof typeof WRAPPING_PURPOSES;
  readonly key: CryptoKey;
}

/** An unlocked vault key, tied to its vault and version so a record cannot be mislabelled. */
export interface VaultKey {
  readonly vaultId: string;
  readonly keyVersion: number;
  readonly key: CryptoKey;
}

export interface VaultKeyId {
  userId: string;
  vaultId: string;
  keyVersion: number;
}

const RECORD_PURPOSES = [
  'vault-item',
  'folder',
  'tag',
  'password-history',
  'attachment-key',
  'attachment-metadata',
  'emergency-contact',
  'share-info',
] as const;
export type RecordPurpose = (typeof RECORD_PURPOSES)[number];

/** Which record an envelope belongs to: what the client asked for, not what the server says. */
export interface RecordId {
  purpose: RecordPurpose;
  recordId: string;
}

/** Splits a uniformly random or Argon2id-derived secret. Does not wipe the secret. */
export async function splitSecret(
  secret: Bytes,
  origin: WrappingKey['origin'],
): Promise<{ authenticationKey: Bytes; wrappingKey: WrappingKey }> {
  const root = await importHkdfKey(secret);
  const noSalt = new Uint8Array(0);
  const authenticationKey = await hkdf(root, noSalt, utf8(`vaultx/v1/${origin}/auth`));
  const wrapping = await hkdf(root, noSalt, utf8(`vaultx/v1/${origin}/wrap`));
  try {
    return { authenticationKey, wrappingKey: { origin, key: await importHkdfKey(wrapping) } };
  } finally {
    wipe(wrapping);
  }
}

/** Which envelope of a vault key this wrapping key opens. Internal. */
export function wrappingContext(wrappingKey: WrappingKey, id: VaultKeyId): EnvelopeContext {
  return {
    purpose: WRAPPING_PURPOSES[wrappingKey.origin],
    scopeId: id.userId,
    recordId: id.vaultId,
    keyVersion: id.keyVersion,
  };
}

/** Creates a vault key on this device. Never accept one that a server offers instead. */
export async function createVaultKey(
  wrappingKey: WrappingKey,
  id: VaultKeyId,
): Promise<{ vaultKey: VaultKey; wrappedVaultKey: Bytes }> {
  const raw = systemRandomBytes(KEY_BYTES);
  try {
    const context = wrappingContext(wrappingKey, id);
    const wrappedVaultKey = await envelopes.seal(wrappingKey.key, context, raw);
    // Opened once before anything is encrypted with it: a mistake here would lose the vault.
    const vaultKey = await unwrapVaultKey(wrappingKey, id, wrappedVaultKey);
    return { vaultKey, wrappedVaultKey };
  } finally {
    wipe(raw);
  }
}

export async function unwrapVaultKey(
  wrappingKey: WrappingKey,
  id: VaultKeyId,
  wrappedVaultKey: Uint8Array,
): Promise<VaultKey> {
  const context = wrappingContext(wrappingKey, id);
  const raw = await envelopes.open(wrappingKey.key, context, wrappedVaultKey);
  try {
    return { vaultId: id.vaultId, keyVersion: id.keyVersion, key: await importHkdfKey(raw) };
  } finally {
    wipe(raw);
  }
}

/** Same vault key under another wrapping key: password change, or setting up a recovery key. */
export async function rewrapVaultKey(
  from: WrappingKey,
  to: WrappingKey,
  id: VaultKeyId,
  wrappedVaultKey: Uint8Array,
): Promise<Bytes> {
  const raw = await envelopes.open(from.key, wrappingContext(from, id), wrappedVaultKey);
  try {
    return await envelopes.seal(to.key, wrappingContext(to, id), raw);
  } finally {
    wipe(raw);
  }
}

/** Step 2 of a rotation: the next key of the same vault. Then re-encrypt every record. */
export function createNextVaultKey(
  current: VaultKey,
  wrappingKey: WrappingKey,
  userId: string,
): Promise<{ vaultKey: VaultKey; wrappedVaultKey: Bytes }> {
  if (current.keyVersion >= MAX_KEY_VERSION) throw new CryptoError('invalid-input');
  const keyVersion = current.keyVersion + 1;
  return createVaultKey(wrappingKey, { userId, vaultId: current.vaultId, keyVersion });
}

function recordContext(vaultKey: VaultKey, record: RecordId): EnvelopeContext {
  if (!RECORD_PURPOSES.includes(record.purpose)) throw new CryptoError('invalid-input');
  return {
    purpose: record.purpose,
    scopeId: vaultKey.vaultId,
    recordId: record.recordId,
    keyVersion: vaultKey.keyVersion,
  };
}

export async function encryptRecord(
  vaultKey: VaultKey,
  record: RecordId,
  plaintext: Uint8Array,
): Promise<Bytes> {
  return envelopes.seal(vaultKey.key, recordContext(vaultKey, record), plaintext);
}

export async function decryptRecord(
  vaultKey: VaultKey,
  record: RecordId,
  envelope: Uint8Array,
): Promise<Bytes> {
  return envelopes.open(vaultKey.key, recordContext(vaultKey, record), envelope);
}

/** For rotation, and for moving a record to the newest suite (pass the same key twice). */
export async function reencryptRecord(
  from: VaultKey,
  to: VaultKey,
  record: RecordId,
  envelope: Uint8Array,
): Promise<Bytes> {
  if (from.vaultId !== to.vaultId) throw new CryptoError('invalid-input');
  const plaintext = await decryptRecord(from, record, envelope);
  try {
    return await encryptRecord(to, record, plaintext);
  } finally {
    wipe(plaintext);
  }
}
