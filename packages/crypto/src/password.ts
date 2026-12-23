/**
 * Master password to keys. Separate entry point, `@vaultx/crypto/password`, because it loads
 * libsodium: import it only in the key derivation worker, whose CSP allows WebAssembly.
 */
import { CryptoError } from './errors.js';
import { KDF_PROFILES, KDF_SALT_BYTES, kdfProfileOf, type Argon2idParams } from './kdf-profiles.js';
import { splitSecret, type WrappingKey } from './keys.js';
import { KEY_BYTES, utf8, wipe, type Bytes } from './primitives.js';

/** The smallest valid module: a header without content. */
const EMPTY_WASM = Uint8Array.of(0, 0x61, 0x73, 0x6d, 1, 0, 0, 0);

async function loadSodium() {
  try {
    // Throws if the CSP blocks WebAssembly. Checked first so that nothing slower is ever used.
    new WebAssembly.Module(EMPTY_WASM);
    const { default: sodium } = await import('libsodium-wrappers-sumo');
    await sodium.ready;
    return sodium;
  } catch {
    throw new CryptoError('unavailable');
  }
}

/** NFC, then UTF-8. Not trimmed: spaces are part of the password. */
export function encodePassword(password: string): Bytes {
  if (password.length === 0 || !password.isWellFormed()) throw new CryptoError('invalid-input');
  return utf8(password.normalize('NFC'));
}

async function argon2id(password: Bytes, salt: Bytes, params: Argon2idParams): Promise<Bytes> {
  const sodium = await loadSodium();
  try {
    return new Uint8Array(
      sodium.crypto_pwhash(
        KEY_BYTES,
        password,
        salt,
        params.iterations,
        params.memoryKiB * 1024,
        sodium.crypto_pwhash_ALG_ARGON2ID13,
      ),
    );
  } catch {
    // For example, not enough memory.
    throw new CryptoError('unavailable');
  }
}

/**
 * The authentication key goes to the server over TLS and is then wiped by the caller. The wrapping
 * key stays on the device.
 */
export async function deriveKeysFromPassword(
  password: string,
  salt: Uint8Array,
  params: Argon2idParams,
): Promise<{ authenticationKey: Bytes; wrappingKey: WrappingKey }> {
  // Before any work: the server chose these values.
  const profile = KDF_PROFILES[kdfProfileOf(params)];
  if (salt.length !== KDF_SALT_BYTES) throw new CryptoError('unsupported-kdf');
  const encoded = encodePassword(password);
  try {
    const masterKey = await argon2id(encoded, new Uint8Array(salt), profile);
    try {
      return await splitSecret(masterKey, 'password');
    } finally {
      wipe(masterKey);
    }
  } finally {
    wipe(encoded);
  }
}
