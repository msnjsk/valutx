/** Vault recovery key. docs/security/RECOVERY_MODEL.md, section 2. */
import { CryptoError } from './errors.js';
import { splitSecret, type WrappingKey } from './keys.js';
import {
  concat,
  equalBytes,
  subtle,
  systemRandomBytes,
  wipe,
  type Bytes,
  type RandomBytes,
} from './primitives.js';

const SECRET_BYTES = 20;
const CHECKSUM_BYTES = 5;
const CHARACTERS = ((SECRET_BYTES + CHECKSUM_BYTES) * 8) / 5;
/** Crockford Base32: no I, L, O or U. */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

export interface RecoveryKeys {
  authenticationKey: Bytes;
  wrappingKey: WrappingKey;
}

/** Finds typing errors only. It is part of the key and is never stored elsewhere. */
async function checksum(secret: Bytes): Promise<Bytes> {
  return new Uint8Array(await subtle().digest('SHA-256', secret)).slice(0, CHECKSUM_BYTES);
}

function toBase32(bytes: Uint8Array): string {
  const bits = Array.from(bytes, (byte) => byte.toString(2).padStart(8, '0')).join('');
  return (bits.match(/.{5}/g) ?? []).map((five) => ALPHABET.charAt(parseInt(five, 2))).join('');
}

function fromBase32(text: string): Bytes {
  const clean = text.toUpperCase().replace(/[\s-]/g, '').replace(/[IL]/g, '1').replace(/O/g, '0');
  const values = Array.from(clean, (character) => ALPHABET.indexOf(character));
  if (values.length !== CHARACTERS || values.includes(-1)) {
    throw new CryptoError('invalid-recovery-key');
  }
  const bits = values.map((value) => value.toString(2).padStart(5, '0')).join('');
  return Uint8Array.from(bits.match(/.{8}/g) ?? [], (eight) => parseInt(eight, 2));
}

/** `text` is shown to the user once and must not be stored or logged. */
export async function createRecoveryKey(
  randomBytes: RandomBytes = systemRandomBytes,
): Promise<RecoveryKeys & { text: string }> {
  const secret = randomBytes(SECRET_BYTES);
  const combined = concat(secret, await checksum(secret));
  try {
    return {
      text: (toBase32(combined).match(/.{4}/g) ?? []).join('-'),
      ...(await splitSecret(secret, 'recovery')),
    };
  } finally {
    wipe(secret, combined);
  }
}

export async function readRecoveryKey(text: string): Promise<RecoveryKeys> {
  const bytes = fromBase32(text);
  const secret = bytes.slice(0, SECRET_BYTES);
  try {
    if (!equalBytes(await checksum(secret), bytes.slice(SECRET_BYTES))) {
      throw new CryptoError('invalid-recovery-key');
    }
    return await splitSecret(secret, 'recovery');
  } finally {
    wipe(bytes, secret);
  }
}
