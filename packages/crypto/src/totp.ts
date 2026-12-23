/** One-time codes of websites (RFC 6238), computed on the device from a key stored in the vault. */
import { CryptoError } from './errors.js';
import { subtle, wipe, type Bytes } from './primitives.js';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const HASHES = { SHA1: 'SHA-1', SHA256: 'SHA-256', SHA512: 'SHA-512' } as const;

export interface TotpSettings {
  secret: Bytes;
  hash: (typeof HASHES)[keyof typeof HASHES];
  digits: number;
  period: number;
}

function fromBase32(text: string): Bytes {
  const clean = text.toUpperCase().replace(/[\s-]/g, '').replace(/=+$/, '');
  if (!/^[A-Z2-7]{8,}$/.test(clean)) throw new CryptoError('invalid-input');
  const bytes = new Uint8Array(Math.floor((clean.length * 5) / 8));
  let buffer = 0;
  let bits = 0;
  let index = 0;
  for (const character of clean) {
    buffer = ((buffer << 5) | ALPHABET.indexOf(character)) & 0xfff;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes[index++] = (buffer >> bits) & 0xff;
    }
  }
  return bytes;
}

/** Accepts the key in Base32, as websites show it, or a whole `otpauth://totp/` address. */
export function readTotpKey(text: string): TotpSettings {
  const trimmed = text.trim();
  if (!/^otpauth:/i.test(trimmed)) {
    return { secret: fromBase32(trimmed), hash: 'SHA-1', digits: 6, period: 30 };
  }
  if (!/^otpauth:\/\/totp\//i.test(trimmed) || !URL.canParse(trimmed)) {
    throw new CryptoError('invalid-input');
  }
  const query = new URL(trimmed).searchParams;
  const name = (query.get('algorithm') ?? 'SHA1').toUpperCase().replace('-', '');
  const digits = Number(query.get('digits') ?? 6);
  const period = Number(query.get('period') ?? 30);
  const known = Object.hasOwn(HASHES, name) && [6, 7, 8].includes(digits);
  if (!known || !Number.isInteger(period) || period < 10 || period > 300) {
    throw new CryptoError('invalid-input');
  }
  const hash = HASHES[name as keyof typeof HASHES];
  return { secret: fromBase32(query.get('secret') ?? ''), hash, digits, period };
}

export async function currentTotpCode(
  text: string,
  now: number = Date.now(),
): Promise<{ code: string; secondsLeft: number; period: number }> {
  const { secret, hash, digits, period } = readTotpKey(text);
  const api = subtle();
  const key = await api.importKey('raw', secret, { name: 'HMAC', hash }, false, ['sign']);
  wipe(secret);
  const seconds = Math.floor(now / 1000);
  const counter = new DataView(new ArrayBuffer(8));
  counter.setBigUint64(0, BigInt(Math.floor(seconds / period)));
  const mac = new DataView(await api.sign('HMAC', key, counter.buffer));
  const offset = mac.getUint8(mac.byteLength - 1) & 0x0f;
  const number = (mac.getUint32(offset) & 0x7fffffff) % 10 ** digits;
  return {
    code: String(number).padStart(digits, '0'),
    secondsLeft: period - (seconds % period),
    period,
  };
}
