/**
 * The one ciphertext format of VaultX. docs/security/ENCRYPTION_ARCHITECTURE.md, section 4.
 * Internal: apps use keys.ts, which ties each key to its vault, version and purposes.
 */
import { CryptoError } from './errors.js';
import { pad, unpad } from './padding.js';
import {
  aesGcm,
  concat,
  equalBytes,
  hkdf,
  KEY_BYTES,
  NONCE_BYTES,
  systemRandomBytes,
  TAG_BYTES,
  utf8,
  wipe,
  type Bytes,
  type RandomBytes,
} from './primitives.js';

/** `key`: exactly 32 bytes, not padded. `content`: any bytes up to 1 MiB, padded. */
const PURPOSES = {
  'vault-key': 'key',
  'recovery-vault-key': 'key',
  'vault-item': 'content',
  folder: 'content',
  tag: 'content',
  'password-history': 'content',
  'attachment-key': 'key',
  'attachment-metadata': 'content',
  // Not vault data: the key belongs to the server. Used only by server.ts.
  'totp-secret': 'content',
  'emergency-contact': 'content',
  'share-info': 'content',
  'private-key': 'key',
  'share-payload': 'content',
  backup: 'key',
  // Contexts of other formats: files.ts and contact.ts. An envelope with them is refused.
  'attachment-chunk': 'other',
  'backup-content': 'other',
  'emergency-vault-key': 'other',
} as const;

export type EnvelopePurpose = keyof typeof PURPOSES;

/** Built by the reader from what it asked for. Never taken from the envelope. */
export interface EnvelopeContext {
  purpose: EnvelopePurpose;
  /** Vault UUID, or user UUID for wrapped vault keys. */
  scopeId: string;
  recordId: string;
  /** Version of the vault key that is used, or that is inside. */
  keyVersion: number;
}

export const FORMAT_VERSION = 1;
export const SUITE = 1;
const HEAD_BYTES = 2;
const SALT_BYTES = 32;
const COMMITMENT_BYTES = 32;
const HEADER_BYTES = HEAD_BYTES + SALT_BYTES + COMMITMENT_BYTES + NONCE_BYTES;
export const ENVELOPE_OVERHEAD = HEADER_BYTES + TAG_BYTES;

const ENCRYPT_LABEL = utf8('vaultx/v1/envelope/encrypt\0');
const COMMIT_LABEL = utf8('vaultx/v1/envelope/commit\0');

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
/** PostgreSQL integer. */
export const MAX_KEY_VERSION = 2 ** 31 - 1;

function uuidBytes(id: string): Bytes {
  if (!UUID.test(id)) throw new CryptoError('invalid-input');
  return Uint8Array.from(id.replaceAll('-', '').match(/../g) ?? [], (hex) => parseInt(hex, 16));
}

function kindOf(purpose: EnvelopePurpose): 'key' | 'content' {
  // Object.hasOwn: the value may come from code that is not type-checked.
  const kind = Object.hasOwn(PURPOSES, purpose) ? PURPOSES[purpose] : 'other';
  if (kind === 'other') throw new CryptoError('invalid-input');
  return kind;
}

export function encodeContext(context: EnvelopeContext): Bytes {
  const { purpose, keyVersion } = context;
  if (!Number.isInteger(keyVersion) || keyVersion < 1 || keyVersion > MAX_KEY_VERSION) {
    throw new CryptoError('invalid-input');
  }
  const version = new Uint8Array(4);
  new DataView(version.buffer).setUint32(0, keyVersion);
  const name = utf8(purpose);
  return concat(
    Uint8Array.of(name.length),
    name,
    uuidBytes(context.scopeId),
    uuidBytes(context.recordId),
    version,
  );
}

async function deriveKeys(inputKey: CryptoKey, salt: Bytes, head: Bytes, context: Bytes) {
  const [encryptionKey, commitment] = await Promise.all([
    hkdf(inputKey, salt, concat(ENCRYPT_LABEL, head, context)),
    hkdf(inputKey, salt, concat(COMMIT_LABEL, head, context)),
  ]);
  return { encryptionKey, commitment };
}

/**
 * `readable` lists the accepted suites; there is no fallback to anything else. A later suite with
 * another construction gets its own branch here. Tests use a second number to exercise migration.
 */
export function createEnvelopeCodec(writeSuite: number, readable: readonly number[]) {
  async function seal(
    inputKey: CryptoKey,
    context: EnvelopeContext,
    plaintext: Uint8Array,
    randomBytes: RandomBytes = systemRandomBytes,
  ): Promise<Bytes> {
    const kind = kindOf(context.purpose);
    const contextBytes = encodeContext(context);
    if (kind === 'key' && plaintext.length !== KEY_BYTES) throw new CryptoError('invalid-input');
    const content = kind === 'content' ? pad(plaintext) : new Uint8Array(plaintext);

    const salt = randomBytes(SALT_BYTES);
    const nonce = randomBytes(NONCE_BYTES);
    const head = Uint8Array.of(FORMAT_VERSION, writeSuite);
    const { encryptionKey, commitment } = await deriveKeys(inputKey, salt, head, contextBytes);
    const header = concat(head, salt, commitment, nonce);
    try {
      const aad = concat(header, contextBytes);
      return concat(header, await aesGcm('encrypt', encryptionKey, nonce, content, aad));
    } finally {
      wipe(encryptionKey, content);
    }
  }

  async function open(
    inputKey: CryptoKey,
    context: EnvelopeContext,
    envelope: Uint8Array,
  ): Promise<Bytes> {
    const kind = kindOf(context.purpose);
    const contextBytes = encodeContext(context);
    if (
      envelope.length < ENVELOPE_OVERHEAD ||
      envelope[0] !== FORMAT_VERSION ||
      !readable.includes(envelope[1] as number)
    ) {
      throw new CryptoError('unsupported-envelope');
    }
    // A copy, so that the bytes that were checked are the bytes that are used.
    const bytes = new Uint8Array(envelope);
    const header = bytes.slice(0, HEADER_BYTES);
    const head = header.slice(0, HEAD_BYTES);
    const salt = header.slice(HEAD_BYTES, HEAD_BYTES + SALT_BYTES);
    const storedCommitment = header.slice(HEAD_BYTES + SALT_BYTES, HEADER_BYTES - NONCE_BYTES);
    const nonce = header.slice(HEADER_BYTES - NONCE_BYTES);

    const { encryptionKey, commitment } = await deriveKeys(inputKey, salt, head, contextBytes);
    try {
      if (!equalBytes(commitment, storedCommitment)) throw new CryptoError('decryption-failed');
      const aad = concat(header, contextBytes);
      const content = await aesGcm(
        'decrypt',
        encryptionKey,
        nonce,
        bytes.slice(HEADER_BYTES),
        aad,
      ).catch(() => {
        throw new CryptoError('decryption-failed');
      });
      if (kind === 'content') {
        try {
          return unpad(content);
        } finally {
          wipe(content);
        }
      }
      if (content.length !== KEY_BYTES) throw new CryptoError('decryption-failed');
      return content;
    } finally {
      wipe(encryptionKey);
    }
  }

  return { seal, open };
}

export const envelopes = createEnvelopeCodec(SUITE, [SUITE]);
