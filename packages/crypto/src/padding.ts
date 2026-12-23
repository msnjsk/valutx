/** ISO/IEC 7816-4 padding to size classes. Specification, section 4 "Padding". */
import { CryptoError } from './errors.js';
import type { Bytes } from './primitives.js';

export const MAX_PADDED_PLAINTEXT = 1024 * 1024;
const SMALL_STEP = 256;
const LARGE_STEP = 4096;

/** The smallest class that is larger than the content: at least one marker byte must fit. */
export function paddedLength(length: number): number {
  const step = length < LARGE_STEP ? SMALL_STEP : LARGE_STEP;
  return (Math.floor(length / step) + 1) * step;
}

export function pad(content: Uint8Array): Bytes {
  if (content.length > MAX_PADDED_PLAINTEXT) throw new CryptoError('invalid-input');
  const padded = new Uint8Array(paddedLength(content.length));
  padded.set(content);
  padded[content.length] = 0x80;
  return padded;
}

export function unpad(padded: Bytes): Bytes {
  let end = padded.length - 1;
  while (end >= 0 && padded[end] === 0) end -= 1;
  // Exactly one encoding is valid for each content, so the class is checked too.
  if (end < 0 || padded[end] !== 0x80 || paddedLength(end) !== padded.length) {
    throw new CryptoError('decryption-failed');
  }
  return padded.slice(0, end);
}
