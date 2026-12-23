/**
 * Cryptography for the API: checking authentication keys, random tokens, and the second factor.
 * Separate entry point, `@vaultx/crypto/server`, because it needs Node.js. Nothing here can open a
 * vault, and no function takes a master password. docs/security/ENCRYPTION_ARCHITECTURE.md, 13.
 */
import { argon2, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { envelopes } from './envelope.js';
import { CryptoError } from './errors.js';
import { KDF_SALT_BYTES } from './kdf-profiles.js';
import { importHkdfKey, KEY_BYTES, wipe, type Bytes } from './primitives.js';

const argon2Async = promisify(argon2);

/**
 * OWASP minimum. The input is already the output of the client's much more expensive Argon2id, so
 * this only makes a stolen verifier useless for signing in.
 */
const VERIFIER_COST = { memory: 19_456, passes: 2, parallelism: 1 } as const;
const VERIFIER_PREFIX = '$argon2id$v=19$m=19456,t=2,p=1$';
const VERIFIER_SALT_BYTES = 16;

const base64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64').replace(/=+$/, '');

function hashKey(authenticationKey: Uint8Array, salt: Buffer): Promise<Buffer> {
  if (authenticationKey.length !== KEY_BYTES) throw new CryptoError('invalid-input');
  return argon2Async('argon2id', {
    message: authenticationKey,
    nonce: salt,
    tagLength: KEY_BYTES,
    ...VERIFIER_COST,
  });
}

/** PHC string for `UserCredential.authVerifier`. */
export async function createVerifier(authenticationKey: Uint8Array): Promise<string> {
  const salt = randomBytes(VERIFIER_SALT_BYTES);
  return `${VERIFIER_PREFIX}${base64(salt)}$${base64(await hashKey(authenticationKey, salt))}`;
}

/**
 * Pass `null` for an unknown account: the same work is done, so that the time does not show
 * whether the account exists.
 */
export async function checkVerifier(
  verifier: string | null,
  authenticationKey: Uint8Array,
): Promise<boolean> {
  if (verifier === null) {
    await hashKey(authenticationKey, Buffer.alloc(VERIFIER_SALT_BYTES));
    return false;
  }
  if (!verifier.startsWith(VERIFIER_PREFIX)) throw new CryptoError('invalid-input');
  const [salt, hash] = verifier.slice(VERIFIER_PREFIX.length).split('$');
  const expected = Buffer.from(hash ?? '', 'base64');
  const actual = await hashKey(authenticationKey, Buffer.from(salt ?? '', 'base64'));
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

/**
 * For secrets that are uniformly random and at least 80 bits long: tokens, recovery codes and the
 * recovery authentication key. Never for anything a person chose.
 */
export function hashRandomSecret(secret: string | Uint8Array): Bytes {
  return new Uint8Array(createHash('sha256').update(secret).digest());
}

export function matchesRandomSecret(secret: string | Uint8Array, hash: Uint8Array): boolean {
  const actual = hashRandomSecret(secret);
  return hash.length === actual.length && timingSafeEqual(actual, hash);
}

/** 256 random bits for a cookie or a link. Only the hash may be stored. */
export function createToken(): { token: string; hash: Bytes } {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: hashRandomSecret(token) };
}

function keyed(serverSecret: Uint8Array, label: string, text: string): Buffer {
  if (serverSecret.length < KEY_BYTES) throw new CryptoError('invalid-input');
  return createHmac('sha256', serverSecret).update(`vaultx/v1/server/${label}\0${text}`).digest();
}

/** The salt that an unknown email appears to have: always the same, and not predictable (T15). */
export function decoyKdfSalt(serverSecret: Uint8Array, email: string): Bytes {
  return new Uint8Array(keyed(serverSecret, 'decoy-salt', email)).slice(0, KDF_SALT_BYTES);
}

/** Lets rate limits count an address or email without storing it in Redis. */
export function pseudonym(serverSecret: Uint8Array, value: string): string {
  return keyed(serverSecret, 'pseudonym', value).toString('base64url');
}

// ------------------------------------------------------------------ TOTP (RFC 6238)

const TOTP_STEP_SECONDS = 30;
const TOTP_SECRET_BYTES = 20;
const RFC4648 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
/** Crockford Base32: no I, L, O or U. */
const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

function base32(bytes: Uint8Array, alphabet: string): string {
  const bits = Array.from(bytes, (byte) => byte.toString(2).padStart(8, '0')).join('');
  return (bits.match(/.{5}/g) ?? []).map((five) => alphabet.charAt(parseInt(five, 2))).join('');
}

export const createTotpSecret = (): Bytes => new Uint8Array(randomBytes(TOTP_SECRET_BYTES));

/** What authenticator apps expect. 20 bytes need no padding. */
export const totpSecretText = (secret: Uint8Array): string => base32(secret, RFC4648);

export function totpCode(secret: Uint8Array, step: number, digits = 6): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', secret).update(counter).digest();
  const offset = mac.readUInt8(mac.length - 1) & 0x0f;
  const number = mac.readUInt32BE(offset) & 0x7fffffff;
  return String(number % 10 ** digits).padStart(digits, '0');
}

/**
 * Accepts the current 30 seconds and one step either side. Returns the matching step, which the
 * caller must store, or null. Steps up to `lastAcceptedStep` are refused, so a code works once.
 */
export function checkTotp(
  secret: Uint8Array,
  code: string,
  lastAcceptedStep: number | null,
  now: number = Date.now(),
): number | null {
  const current = Math.floor(now / 1000 / TOTP_STEP_SECONDS);
  let match: number | null = null;
  for (const step of [current - 1, current, current + 1]) {
    const expected = Buffer.from(totpCode(secret, step));
    const given = Buffer.from(code);
    const equal = expected.length === given.length && timingSafeEqual(expected, given);
    if (equal && step > (lastAcceptedStep ?? -1)) match = step;
  }
  return match;
}

const totpContext = (userId: string, keyVersion: number) =>
  ({ purpose: 'totp-secret', scopeId: userId, recordId: userId, keyVersion }) as const;

/** Encrypted at rest with a key that the server holds. This is not part of the vault. */
export async function sealTotpSecret(
  serverKey: Bytes,
  userId: string,
  keyVersion: number,
  secret: Uint8Array,
): Promise<Bytes> {
  if (serverKey.length !== KEY_BYTES) throw new CryptoError('invalid-input');
  return envelopes.seal(await importHkdfKey(serverKey), totpContext(userId, keyVersion), secret);
}

export async function openTotpSecret(
  serverKey: Bytes,
  userId: string,
  keyVersion: number,
  envelope: Uint8Array,
): Promise<Bytes> {
  if (serverKey.length !== KEY_BYTES) throw new CryptoError('invalid-input');
  return envelopes.open(await importHkdfKey(serverKey), totpContext(userId, keyVersion), envelope);
}

// ------------------------------------------------------------------ Second-factor recovery codes

/** 80 random bits as four groups of four. They replace a TOTP code and open no vault. */
export function createRecoveryCode(): { text: string; hash: string } {
  const bytes = randomBytes(10);
  const characters = base32(bytes, CROCKFORD);
  wipe(bytes);
  const text = (characters.match(/.{4}/g) ?? []).join('-');
  return { text, hash: hashRecoveryCode(text) };
}

/** Tolerates lower case, spaces, missing hyphens, and I, L or O for 1 and 0. */
export function hashRecoveryCode(text: string): string {
  const clean = text.toUpperCase().replace(/[\s-]/g, '').replace(/[IL]/g, '1').replace(/O/g, '0');
  return Buffer.from(hashRandomSecret(clean)).toString('hex');
}
