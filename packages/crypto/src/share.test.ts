import { describe, expect, it } from 'vitest';
import vectors from '../test-vectors/vaultx-v1.json' with { type: 'json' };
import { KDF_PROFILES } from './kdf-profiles.js';
import { deriveSharePassword } from './password.js';
import { hkdf, importHkdfKey } from './primitives.js';
import { createLink, decryptShare, encryptShare, readShareLink, shareKeys } from './share.js';
import { expectCode, fromHex, OTHER, RECORD, toHex } from './testing.js';

const none = new Uint8Array(0);
const secret = new TextEncoder().encode('{"password":"hunter2"}');
const params = KDF_PROFILES.standard;

it.each(vectors.shares)('$name: the second implementation agrees', async (vector) => {
  const link = await readShareLink(vector.link);
  expect(link.text).toBe(vector.link);
  expect(toHex(link.accessToken)).toBe(vector.accessToken);
  const passwordKey =
    vector.password && vector.salt
      ? await deriveSharePassword(vector.password, fromHex(vector.salt), params)
      : undefined;
  expect(passwordKey && toHex(passwordKey)).toBe(vector.passwordKey);
  const keys = await shareKeys(link, passwordKey);
  const auth = keys.passwordAuthenticationKey;
  expect(auth && toHex(auth)).toBe(vector.passwordAuthenticationKey);
  const expected = await hkdf(await importHkdfKey(fromHex(vector.shareKey)), none, none);
  expect(await hkdf(keys.shareKey.key, none, none)).toEqual(expected);
});

describe('a share', () => {
  it('opens with its link, and with nothing else', async () => {
    const link = await createLink();
    const { shareKey } = await shareKeys(link, undefined);
    const envelope = await encryptShare(shareKey, RECORD, secret);
    const again = await shareKeys(await readShareLink(link.text), undefined);
    expect(await decryptShare(again.shareKey, RECORD, envelope)).toEqual(secret);
    expect(shareKey.key.extractable).toBe(false);
    await expectCode(decryptShare(shareKey, OTHER, envelope), 'decryption-failed');
    const other = await shareKeys(await createLink(), undefined);
    await expectCode(decryptShare(other.shareKey, RECORD, envelope), 'decryption-failed');
    // What the server receives is no key.
    const token = { use: 'share', key: await importHkdfKey(link.accessToken) } as const;
    await expectCode(decryptShare(token, RECORD, envelope), 'decryption-failed');
  });

  it('with a password needs both, also to prove the password to the server', async () => {
    const link = await createLink();
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const passwordKey = await deriveSharePassword('open sesame', salt, params);
    const right = await shareKeys(link, passwordKey);
    const envelope = await encryptShare(right.shareKey, RECORD, secret);
    const wrongKey = await deriveSharePassword('Open sesame', salt, params);
    const attempts = [
      await shareKeys(link, undefined),
      await shareKeys(link, wrongKey),
      await shareKeys(await createLink(), passwordKey),
    ];
    for (const { shareKey, passwordAuthenticationKey } of attempts) {
      await expectCode(decryptShare(shareKey, RECORD, envelope), 'decryption-failed');
      expect(passwordAuthenticationKey).not.toEqual(right.passwordAuthenticationKey);
    }
    // The server stores a hash of this. It must not be enough to test guesses without the link.
    expect(right.passwordAuthenticationKey).not.toEqual(passwordKey);
  });

  it.each(['', 'A'.repeat(42), 'A'.repeat(44), `${'A'.repeat(42)}B`, `${'A'.repeat(42)}=`])(
    'refuses the malformed link %j',
    async (text) => {
      await expectCode(readShareLink(text), 'invalid-input');
    },
  );

  it('has a new secret each time', async () => {
    const links = await Promise.all(Array.from({ length: 300 }, () => createLink()));
    expect(new Set(links.map(({ text }) => text)).size).toBe(300);
    for (const { text } of links) await expect(readShareLink(text)).resolves.toBeDefined();
  });
});
