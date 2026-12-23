/**
 * Content of files and backups: AES-GCM-HKDF Streaming as published by Google Tink, with HKDF-SHA-512,
 * a derived key of 32 bytes and segments of 1 MiB. docs/security/SHARING_FILES_BACKUP.md, section 2.
 */
import { encodeContext, envelopes, type EnvelopeContext } from './envelope.js';
import { CryptoError } from './errors.js';
import { decryptRecord, encryptRecord, type VaultKey } from './keys.js';
import {
  aesGcm,
  concat,
  hkdf,
  importHkdfKey,
  KEY_BYTES,
  systemRandomBytes,
  TAG_BYTES,
  wipe,
  type Bytes,
  type RandomBytes,
} from './primitives.js';

/** Encrypted length of every segment except the last one. */
export const SEGMENT_BYTES = 1024 * 1024;
const PREFIX_BYTES = 7;
/** Length byte, salt, nonce prefix. */
const HEADER_BYTES = 1 + KEY_BYTES + PREFIX_BYTES;
const FULL = SEGMENT_BYTES - TAG_BYTES;
/** Far above any limit of the apps, and far below the 2^32 segments of the format. */
const MAX_PLAIN_BYTES = 2 ** 40;

/** A random key for one content. It carries what the content is, so it opens nothing else. */
export interface FileKey {
  readonly key: CryptoKey;
  readonly context: Bytes;
}
/** Returns exactly the bytes from `start` to `end`. */
export type ReadBytes = (start: number, end: number) => Promise<Uint8Array>;

const segmentsFor = (size: number) =>
  1 + Math.ceil(Math.max(0, size - (FULL - HEADER_BYTES)) / FULL);

/** Length after encryption. It shows the length of the file. */
export function sealedFileSize(size: number): number {
  if (!Number.isInteger(size) || size < 0 || size > MAX_PLAIN_BYTES) {
    throw new CryptoError('invalid-input');
  }
  return HEADER_BYTES + size + segmentsFor(size) * TAG_BYTES;
}

function nonceOf(prefix: Bytes, index: number, isLast: boolean): Bytes {
  const counter = new Uint8Array(4);
  new DataView(counter.buffer).setUint32(0, index);
  return concat(prefix, counter, Uint8Array.of(isLast ? 1 : 0));
}

async function segmentKey(file: FileKey, salt: Bytes): Promise<Bytes> {
  return hkdf(file.key, salt, file.context);
}

const NO_DATA = new Uint8Array(0);

/** Yields segments of SEGMENT_BYTES; only the last one can be shorter. */
export async function* encryptFile(
  file: FileKey,
  size: number,
  read: ReadBytes,
  randomBytes: RandomBytes = systemRandomBytes,
): AsyncGenerator<Bytes, void> {
  sealedFileSize(size);
  const salt = randomBytes(KEY_BYTES);
  const prefix = randomBytes(PREFIX_BYTES);
  const key = await segmentKey(file, salt);
  try {
    const count = segmentsFor(size);
    let position = 0;
    for (let index = 0; index < count; index += 1) {
      const end = Math.min(size, position + (index === 0 ? FULL - HEADER_BYTES : FULL));
      const plain = new Uint8Array(await read(position, end));
      if (plain.length !== end - position) throw new CryptoError('invalid-input');
      position = end;
      const nonce = nonceOf(prefix, index, index === count - 1);
      const sealed = await aesGcm('encrypt', key, nonce, plain, NO_DATA);
      wipe(plain);
      yield index === 0 ? concat(Uint8Array.of(HEADER_BYTES), salt, prefix, sealed) : sealed;
    }
  } finally {
    wipe(key);
  }
}

/**
 * Yields checked plaintext. Until the generator has ended without an error the content is not
 * complete: do not show or save it before.
 */
export async function* decryptFile(
  file: FileKey,
  sealedSize: number,
  read: ReadBytes,
): AsyncGenerator<Bytes, void> {
  if (!Number.isInteger(sealedSize) || sealedSize < HEADER_BYTES + TAG_BYTES) {
    throw new CryptoError('unsupported-envelope');
  }
  const count = Math.ceil(sealedSize / SEGMENT_BYTES);
  let key: Bytes | undefined;
  let prefix: Bytes = NO_DATA;
  try {
    for (let index = 0; index < count; index += 1) {
      const start = index * SEGMENT_BYTES;
      const end = Math.min(sealedSize, start + SEGMENT_BYTES);
      let sealed = new Uint8Array(await read(start, end));
      if (sealed.length !== end - start) throw new CryptoError('decryption-failed');
      if (index === 0) {
        if (sealed[0] !== HEADER_BYTES) throw new CryptoError('unsupported-envelope');
        key = await segmentKey(file, sealed.slice(1, 1 + KEY_BYTES));
        prefix = sealed.slice(1 + KEY_BYTES, HEADER_BYTES);
        sealed = sealed.slice(HEADER_BYTES);
      }
      // An empty last segment is not something that encryption produces.
      if (sealed.length < TAG_BYTES + (index === 0 ? 0 : 1)) {
        throw new CryptoError('decryption-failed');
      }
      const nonce = nonceOf(prefix, index, index === count - 1);
      yield await aesGcm('decrypt', key as Bytes, nonce, sealed, NO_DATA).catch(() => {
        throw new CryptoError('decryption-failed');
      });
    }
  } finally {
    if (key) wipe(key);
  }
}

async function fileKey(raw: Bytes, context: EnvelopeContext): Promise<FileKey> {
  return { key: await importHkdfKey(raw), context: encodeContext(context) };
}

// ---------------------------------------------------------------- Attachments

/** The version stays 1: a rotation wraps the file key again and leaves the content. */
const attachmentContext = (vaultKey: VaultKey, attachmentId: string): EnvelopeContext => ({
  purpose: 'attachment-chunk',
  scopeId: vaultKey.vaultId,
  recordId: attachmentId,
  keyVersion: 1,
});

export async function createAttachmentKey(
  vaultKey: VaultKey,
  attachmentId: string,
): Promise<{ fileKey: FileKey; wrappedFileKey: Bytes }> {
  const raw = systemRandomBytes(KEY_BYTES);
  try {
    const record = { purpose: 'attachment-key', recordId: attachmentId } as const;
    const wrappedFileKey = await encryptRecord(vaultKey, record, raw);
    return {
      fileKey: await fileKey(raw, attachmentContext(vaultKey, attachmentId)),
      wrappedFileKey,
    };
  } finally {
    wipe(raw);
  }
}

export async function openAttachmentKey(
  vaultKey: VaultKey,
  attachmentId: string,
  wrappedFileKey: Uint8Array,
): Promise<FileKey> {
  const record = { purpose: 'attachment-key', recordId: attachmentId } as const;
  const raw = await decryptRecord(vaultKey, record, wrappedFileKey);
  try {
    return await fileKey(raw, attachmentContext(vaultKey, attachmentId));
  } finally {
    wipe(raw);
  }
}

// ---------------------------------------------------------------- Backups

/** Derived from the password of a backup, in `@vaultx/crypto/password`. Opens only backups. */
export interface BackupKey {
  readonly use: 'backup';
  readonly key: CryptoKey;
}
const backupContext = (
  purpose: 'backup' | 'backup-content',
  backupId: string,
): EnvelopeContext => ({ purpose, scopeId: backupId, recordId: backupId, keyVersion: 1 });

export async function createBackupFileKey(
  backupKey: BackupKey,
  backupId: string,
): Promise<{ fileKey: FileKey; wrappedFileKey: Bytes }> {
  const raw = systemRandomBytes(KEY_BYTES);
  try {
    const wrappedFileKey = await envelopes.seal(
      backupKey.key,
      backupContext('backup', backupId),
      raw,
    );
    return {
      fileKey: await fileKey(raw, backupContext('backup-content', backupId)),
      wrappedFileKey,
    };
  } finally {
    wipe(raw);
  }
}

/** Fails with `decryption-failed` if the password was wrong. */
export async function openBackupFileKey(
  backupKey: BackupKey,
  backupId: string,
  wrappedFileKey: Uint8Array,
): Promise<FileKey> {
  const raw = await envelopes.open(
    backupKey.key,
    backupContext('backup', backupId),
    wrappedFileKey,
  );
  try {
    return await fileKey(raw, backupContext('backup-content', backupId));
  } finally {
    wipe(raw);
  }
}
