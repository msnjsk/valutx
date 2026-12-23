import * as nodeCrypto from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import vectors from '../test-vectors/vaultx-v1.json' with { type: 'json' };
import { envelopes } from './envelope.js';
import {
  createKdfSalt,
  createVaultKey,
  isWeakerProfile,
  KDF_PROFILES,
  kdfProfileOf,
  unwrapVaultKey,
  type Argon2idParams,
} from './index.js';
import { deriveKeysFromPassword, encodePassword } from './password.js';
import { importHkdfKey, type Bytes } from './primitives.js';
import { expectCode, fromHex, RECORD, toHex, USER, VAULT } from './testing.js';

afterEach(() => vi.unstubAllGlobals());

const standard: Argon2idParams = KDF_PROFILES.standard;
const salt = new Uint8Array(16).fill(1);

/** The derived key cannot be exported, so it is compared through an envelope. */
async function expectSameKey(actual: CryptoKey, expected: Bytes): Promise<void> {
  const context = { purpose: 'folder', scopeId: VAULT, recordId: RECORD, keyVersion: 1 } as const;
  const sealed = await envelopes.seal(actual, context, new Uint8Array(1));
  await envelopes.open(await importHkdfKey(expected), context, sealed);
}

describe('deriveKeysFromPassword', () => {
  it.each(vectors.password)('matches the second implementation: $name', async (vector) => {
    const params = { ...vector.params, algorithm: 'argon2id' as const };
    const keys = await deriveKeysFromPassword(vector.password, fromHex(vector.salt), params);
    expect(toHex(keys.authenticationKey)).toBe(vector.authenticationKey);
    expect(keys.authenticationKey).not.toEqual(fromHex(vector.wrappingKey));
    await expectSameKey(keys.wrappingKey.key, fromHex(vector.wrappingKey));
  });

  // Node.js 24.7 and later. On older versions the vectors above still cover Argon2id.
  it.skipIf(!('argon2Sync' in nodeCrypto))('matches Node.js for a random input', async () => {
    type Argon2Sync = (algorithm: string, options: object) => Buffer;
    const { argon2Sync } = nodeCrypto as unknown as { argon2Sync: Argon2Sync };
    const [password, random] = [nodeCrypto.randomUUID(), createKdfSalt()];
    const master = argon2Sync('argon2id', {
      message: password,
      nonce: random,
      memory: standard.memoryKiB,
      passes: standard.iterations,
      parallelism: 1,
      tagLength: 32,
    });
    const expected = nodeCrypto.hkdfSync('sha512', master, '', 'vaultx/v1/password/auth', 32);
    const { authenticationKey } = await deriveKeysFromPassword(password, random, standard);
    expect(toHex(authenticationKey)).toBe(toHex(new Uint8Array(expected)));
  });

  it('unlocks with the right password only', async () => {
    const id = { userId: USER, vaultId: VAULT, keyVersion: 1 };
    const right = await deriveKeysFromPassword('right password', salt, standard);
    const wrong = await deriveKeysFromPassword('Right password', salt, standard);
    const { wrappedVaultKey } = await createVaultKey(right.wrappingKey, id);
    await unwrapVaultKey(right.wrappingKey, id, wrappedVaultKey);
    await expectCode(unwrapVaultKey(wrong.wrappingKey, id, wrappedVaultKey), 'decryption-failed');
  });

  it.each([
    ['less memory', { memoryKiB: 19_456 }],
    ['fewer passes', { iterations: 1 }],
    ['the OWASP minimum', { memoryKiB: 19_456, iterations: 2 }],
    ['more lanes', { parallelism: 4 }],
    ['memory that would exhaust the device', { memoryKiB: 4_194_304 }],
    ['endless passes', { iterations: 1_000_000 }],
    ['not a number', { memoryKiB: Number.NaN }],
    ['another algorithm', { algorithm: 'pbkdf2' as 'argon2id' }],
  ])('refuses parameters from the server: %s', async (_name, change) => {
    const attempt = deriveKeysFromPassword('password', salt, { ...standard, ...change });
    await expectCode(attempt, 'unsupported-kdf');
  });

  it.each([0, 8, 15, 17, 32])('refuses a salt of %i bytes', async (length) => {
    const attempt = deriveKeysFromPassword('password', new Uint8Array(length), standard);
    await expectCode(attempt, 'unsupported-kdf');
  });

  it('stops without WebAssembly instead of using something slower', async () => {
    vi.stubGlobal('WebAssembly', undefined);
    await expectCode(deriveKeysFromPassword('password', salt, standard), 'unavailable');
  });

  it('stops when the CSP blocks WebAssembly', async () => {
    const blocked = function () {
      throw new EvalError('blocked by CSP');
    };
    vi.stubGlobal('WebAssembly', { Module: blocked });
    await expectCode(deriveKeysFromPassword('password', salt, standard), 'unavailable');
  });
});

describe('encodePassword', () => {
  it('gives the same bytes for composed and decomposed letters', () => {
    expect(encodePassword('Schlu\u0308ssel')).toEqual(encodePassword('Schl\u00fcssel'));
  });

  it('keeps spaces and case', () => {
    expect(encodePassword(' a')).not.toEqual(encodePassword('a'));
    expect(encodePassword('A')).not.toEqual(encodePassword('a'));
  });

  it.each(['', 'half a pair \ud83d'])('refuses %j without repeating it', (password) => {
    expect(() => encodePassword(password)).toThrow('Invalid input for a cryptographic operation.');
  });
});

describe('profiles', () => {
  it('recognises the list and orders it', () => {
    expect(kdfProfileOf({ ...KDF_PROFILES.strong })).toBe('strong');
    expect(isWeakerProfile('standard', 'strong')).toBe(true);
    expect(isWeakerProfile('strong', 'standard')).toBe(false);
    expect(isWeakerProfile('standard', 'standard')).toBe(false);
  });
});
