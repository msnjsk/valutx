/** Thin helpers over Web Crypto. Internal: not exported from the package. */
import { CryptoError } from './errors.js';

export type Bytes = Uint8Array<ArrayBuffer>;
/** Injectable inside the package only, for test vectors. */
export type RandomBytes = (length: number) => Bytes;

export const KEY_BYTES = 32;
export const NONCE_BYTES = 12;
export const TAG_BYTES = 16;

export function subtle(): SubtleCrypto {
  // Missing on pages without HTTPS, whatever the type says.
  const api = (globalThis.crypto as Crypto | undefined)?.subtle as SubtleCrypto | undefined;
  if (!api) throw new CryptoError('unavailable');
  return api;
}

export const systemRandomBytes: RandomBytes = (length) =>
  globalThis.crypto.getRandomValues(new Uint8Array(length));

export function utf8(text: string): Bytes {
  return new TextEncoder().encode(text);
}

export function concat(...parts: Uint8Array[]): Bytes {
  const result = new Uint8Array(parts.reduce((length, part) => length + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
}

/** Best effort: the engine may have made copies that cannot be reached. */
export function wipe(...buffers: Uint8Array[]): void {
  for (const buffer of buffers) buffer.fill(0);
}

/** Looks at every byte, so the time does not show where the first difference is. */
export function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let difference = 0;
  a.forEach((byte, index) => (difference |= byte ^ (b[index] as number)));
  return difference === 0;
}

/** Imports key bytes as a non-extractable HKDF key. The caller wipes the bytes. */
export function importHkdfKey(raw: Bytes): Promise<CryptoKey> {
  return subtle().importKey('raw', raw, 'HKDF', false, ['deriveBits']);
}

export async function hkdf(key: CryptoKey, salt: Bytes, info: Bytes): Promise<Bytes> {
  const parameters = { name: 'HKDF', hash: 'SHA-512', salt, info };
  return new Uint8Array(await subtle().deriveBits(parameters, key, KEY_BYTES * 8));
}

export async function aesGcm(
  operation: 'encrypt' | 'decrypt',
  rawKey: Bytes,
  nonce: Bytes,
  data: Bytes,
  additionalData: Bytes,
): Promise<Bytes> {
  const key = await subtle().importKey('raw', rawKey, 'AES-GCM', false, [operation]);
  const parameters = { name: 'AES-GCM', iv: nonce, additionalData, tagLength: TAG_BYTES * 8 };
  return new Uint8Array(await subtle()[operation](parameters, key, data));
}
