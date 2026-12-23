import { randomBytes, randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  checkTotp,
  checkVerifier,
  createRecoveryCode,
  createToken,
  createTotpSecret,
  createVerifier,
  decoyKdfSalt,
  hashRandomSecret,
  hashRecoveryCode,
  matchesRandomSecret,
  openTotpSecret,
  pseudonym,
  sealTotpSecret,
  totpCode,
  totpSecretText,
} from './server.js';

const key = () => new Uint8Array(randomBytes(32));

describe('verifier', () => {
  it('accepts only the same key, and never repeats', async () => {
    const secret = key();
    const verifier = await createVerifier(secret);
    expect(await checkVerifier(verifier, secret)).toBe(true);
    expect(await checkVerifier(verifier, key())).toBe(false);
    expect(await createVerifier(secret)).not.toBe(verifier);
    expect(verifier).not.toContain(Buffer.from(secret).toString('base64').slice(0, 20));
  });

  it('does the work and refuses for an unknown account', async () => {
    expect(await checkVerifier(null, key())).toBe(false);
  });

  it('refuses another key length and an unknown verifier format', async () => {
    await expect(async () => createVerifier(randomBytes(31))).rejects.toThrow();
    const weak = '$argon2id$v=19$m=8,t=1,p=1$c2FsdHNhbHRzYWx0c2E$AAAA';
    await expect(checkVerifier(weak, key())).rejects.toThrow();
    // A verifier with an empty hash must not match anything.
    const empty = (await createVerifier(key())).replace(/[^$]+$/, '');
    expect(await checkVerifier(empty, key())).toBe(false);
  });
});

describe('tokens', () => {
  it('are unique and match only their own hash', () => {
    const { token, hash } = createToken();
    expect(token).toMatch(/^[\w-]{43}$/);
    expect(matchesRandomSecret(token, hash)).toBe(true);
    expect(matchesRandomSecret(createToken().token, hash)).toBe(false);
    expect(matchesRandomSecret(token, new Uint8Array(0))).toBe(false);
    // FIPS 180-2 example.
    expect(Buffer.from(hashRandomSecret('abc')).toString('hex')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });
});

describe('answers for unknown accounts', () => {
  const secret = key();
  it('repeat for one email, and differ by email and by server', () => {
    const salt = decoyKdfSalt(secret, 'a@test.invalid');
    expect(salt).toHaveLength(16);
    expect(decoyKdfSalt(secret, 'a@test.invalid')).toEqual(salt);
    expect(decoyKdfSalt(secret, 'b@test.invalid')).not.toEqual(salt);
    expect(decoyKdfSalt(key(), 'a@test.invalid')).not.toEqual(salt);
  });
  it('refuses a short server secret', () => {
    expect(() => pseudonym(new Uint8Array(31), 'x')).toThrow();
  });
});

describe('TOTP', () => {
  const rfcSecret = Buffer.from('12345678901234567890');

  // RFC 6238, appendix B, SHA-1 rows.
  it.each([
    [59, '94287082'],
    [1111111109, '07081804'],
    [1111111111, '14050471'],
    [1234567890, '89005924'],
    [2000000000, '69279037'],
    [20000000000, '65353130'],
  ])('matches the RFC at %d seconds', (seconds, expected) => {
    expect(totpCode(rfcSecret, Math.floor(seconds / 30), 8)).toBe(expected);
  });

  it('writes the secret in the Base32 of RFC 4648', () => {
    expect(totpSecretText(rfcSecret)).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
  });

  it('accepts one step of clock difference and no more', () => {
    const secret = createTotpSecret();
    const now = 1_800_000_000_000;
    const step = now / 30_000;
    for (const offset of [-1, 0, 1]) {
      expect(checkTotp(secret, totpCode(secret, step + offset), null, now)).toBe(step + offset);
    }
    for (const offset of [-2, 2]) {
      expect(checkTotp(secret, totpCode(secret, step + offset), null, now)).toBeNull();
    }
  });

  it('accepts a code once, and no older code after it', () => {
    const secret = createTotpSecret();
    const now = 1_800_000_000_000;
    const step = now / 30_000;
    expect(checkTotp(secret, totpCode(secret, step), step, now)).toBeNull();
    expect(checkTotp(secret, totpCode(secret, step - 1), step, now)).toBeNull();
  });

  it('refuses input that is not a code', () => {
    for (const code of ['', '12345', '1234567', 'abcdef', '१२३४५६']) {
      expect(checkTotp(createTotpSecret(), code, null)).toBeNull();
    }
  });

  it('encrypts the secret for one user, key and key version', async () => {
    const serverKey = key();
    const user = randomUUID();
    const secret = createTotpSecret();
    const sealed = await sealTotpSecret(serverKey, user, 1, secret);
    expect(await openTotpSecret(serverKey, user, 1, sealed)).toEqual(secret);
    await expect(openTotpSecret(serverKey, randomUUID(), 1, sealed)).rejects.toThrow();
    await expect(openTotpSecret(serverKey, user, 2, sealed)).rejects.toThrow();
    await expect(openTotpSecret(key(), user, 1, sealed)).rejects.toThrow();
  });
});

describe('second-factor recovery codes', () => {
  it('are unique and tolerate how people type them', () => {
    const { text, hash } = createRecoveryCode();
    expect(text).toMatch(/^([0-9A-HJKMNP-TV-Z]{4}-){3}[0-9A-HJKMNP-TV-Z]{4}$/);
    expect(hashRecoveryCode(` ${text.toLowerCase().replaceAll('-', ' ')} `)).toBe(hash);
    expect(hashRecoveryCode('OIL0-0000-0000-0000')).toBe(hashRecoveryCode('0110000000000000'));
    expect(createRecoveryCode().hash).not.toBe(hash);
  });
});
