import { afterEach, describe, expect, it, vi } from 'vitest';
import gcm from '../test-vectors/wycheproof-aes-256-gcm.json' with { type: 'json' };
import hkdfVectors from '../test-vectors/wycheproof-hkdf-sha512.json' with { type: 'json' };
import { aesGcm, concat, equalBytes, hkdf, importHkdfKey, subtle } from './primitives.js';
import { fromHex, toHex } from './testing.js';

afterEach(() => vi.unstubAllGlobals());

describe('platform primitives against published vectors', () => {
  it.each(hkdfVectors.tests)('HKDF-SHA-512, Wycheproof case $tcId', async (test) => {
    const key = await importHkdfKey(fromHex(test.ikm));
    // HKDF output of a shorter length is a prefix of the longer output.
    const output = await hkdf(key, fromHex(test.salt), fromHex(test.info));
    expect(toHex(output)).toBe(test.okm.slice(0, 64));
  });

  it.each(gcm.tests)('AES-256-GCM, Wycheproof case $tcId ($result)', async (test) => {
    const [key, iv, aad] = [fromHex(test.key), fromHex(test.iv), fromHex(test.aad)];
    const sealed = fromHex(test.ct + test.tag);
    const opened = aesGcm('decrypt', key, iv, sealed, aad);
    if (test.result === 'valid') {
      expect(toHex(await opened)).toBe(test.msg);
      expect(await aesGcm('encrypt', key, iv, fromHex(test.msg), aad)).toEqual(sealed);
    } else {
      await expect(opened).rejects.toThrow();
    }
  });
});

describe('helpers', () => {
  it('compares bytes', () => {
    const a = Uint8Array.of(1, 2, 3);
    expect(equalBytes(a, Uint8Array.of(1, 2, 3))).toBe(true);
    expect(equalBytes(a, Uint8Array.of(1, 2, 4))).toBe(false);
    expect(equalBytes(a, Uint8Array.of(0, 2, 3))).toBe(false);
    expect(equalBytes(a, Uint8Array.of(1, 2))).toBe(false);
  });

  it('joins bytes', () => {
    expect(concat(Uint8Array.of(1), new Uint8Array(0), Uint8Array.of(2, 3))).toEqual(
      Uint8Array.of(1, 2, 3),
    );
  });

  it('reports a page without HTTPS instead of using something else', () => {
    vi.stubGlobal('crypto', { getRandomValues: () => undefined });
    expect(() => subtle()).toThrow(expect.objectContaining({ code: 'unavailable' }));
  });
});
