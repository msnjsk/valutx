import { describe, expect, it } from 'vitest';
import { currentTotpCode, readTotpKey } from './totp.js';

/** RFC 6238, appendix B. The keys are "1234567890" repeated to 20, 32 and 64 bytes. */
const KEYS = {
  SHA1: 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ',
  SHA256: 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZA====',
  SHA512:
    'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNA=',
};
const VECTORS: [number, string, string, string][] = [
  [59, '94287082', '46119246', '90693936'],
  [1111111109, '07081804', '68084774', '25091201'],
  [1111111111, '14050471', '67062674', '99943326'],
  [1234567890, '89005924', '91819424', '93441116'],
  [2000000000, '69279037', '90698825', '38618901'],
  [20000000000, '65353130', '77737706', '47863826'],
];

describe('one-time codes', () => {
  it('match the vectors of RFC 6238', async () => {
    for (const [seconds, ...expected] of VECTORS) {
      for (const [index, hash] of (['SHA1', 'SHA256', 'SHA512'] as const).entries()) {
        const uri = `otpauth://totp/x?secret=${KEYS[hash]}&algorithm=${hash}&digits=8`;
        expect((await currentTotpCode(uri, seconds * 1000)).code).toBe(expected[index]);
      }
    }
  });

  it('accept a plain key as websites print it', async () => {
    const text = ' gezd gnbv gy3t qojq gezd gnbv gy3t qojq ';
    expect(await currentTotpCode(text, 59_000)).toEqual({
      code: '287082',
      secondsLeft: 1,
      period: 30,
    });
  });

  it.each([
    '',
    'not base32!',
    'otpauth://hotp/x?secret=GEZDGNBVGY3TQOJQ&counter=1',
    'otpauth://totp/x',
    'otpauth://totp/x?secret=GEZDGNBVGY3TQOJQ&digits=5',
    'otpauth://totp/x?secret=GEZDGNBVGY3TQOJQ&period=0',
    'otpauth://totp/x?secret=GEZDGNBVGY3TQOJQ&algorithm=MD5',
    'otpauth://totp/x?secret=GEZDGNBVGY3TQOJQ&algorithm=toString',
  ])('refuse %j', (text) => {
    expect(() => readTotpKey(text)).toThrow(expect.objectContaining({ code: 'invalid-input' }));
  });
});
