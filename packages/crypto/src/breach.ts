/** Fingerprint for the range search of Pwned Passwords. Never use it to store or compare secrets. */
import { subtle, utf8, wipe } from './primitives.js';

/** Hexadecimal digits that leave the device: 20 of 160 bits. */
export const BREACH_PREFIX_LENGTH = 5;

/**
 * SHA-1, because that list is published in it. The prefix may be sent; the suffix must stay here and
 * is compared with all suffixes that the list has for the prefix.
 */
export async function breachFingerprint(
  password: string,
): Promise<{ prefix: string; suffix: string }> {
  const bytes = utf8(password);
  const hash = new Uint8Array(await subtle().digest('SHA-1', bytes));
  wipe(bytes);
  const hex = Array.from(hash, (byte) => byte.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase();
  return { prefix: hex.slice(0, BREACH_PREFIX_LENGTH), suffix: hex.slice(BREACH_PREFIX_LENGTH) };
}
