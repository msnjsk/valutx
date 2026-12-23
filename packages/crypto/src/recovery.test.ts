import { describe, expect, it } from 'vitest';
import vectors from '../test-vectors/vaultx-v1.json' with { type: 'json' };
import { createRecoveryKey, readRecoveryKey } from './recovery.js';
import { expectCode, fixedRandom, fromHex, toHex } from './testing.js';

const first = vectors.recovery[0] as (typeof vectors.recovery)[number];

describe('recovery key', () => {
  it.each(vectors.recovery)('matches the second implementation: $name', async (vector) => {
    const created = await createRecoveryKey(fixedRandom(fromHex(vector.secret)));
    expect(created.text).toBe(vector.text);
    expect(toHex(created.authenticationKey)).toBe(vector.authenticationKey);
    const read = await readRecoveryKey(vector.text);
    expect(toHex(read.authenticationKey)).toBe(vector.authenticationKey);
  });

  it('is new each time and has ten groups of four', async () => {
    const [a, b] = await Promise.all([createRecoveryKey(), createRecoveryKey()]);
    expect(a.text).toMatch(/^([0-9A-HJKMNP-TV-Z]{4}-){9}[0-9A-HJKMNP-TV-Z]{4}$/);
    expect(a.text).not.toBe(b.text);
  });

  it('accepts lower case, spaces and letters that look alike', async () => {
    const typed = first.text
      .toLowerCase()
      .replaceAll('-', ' ')
      .replaceAll('0', 'o')
      .replaceAll('1', 'l');
    const read = await readRecoveryKey(` ${typed}\n`);
    expect(toHex(read.authenticationKey)).toBe(first.authenticationKey);
  });

  it('finds every single wrong character', async () => {
    for (let index = 0; index < first.text.length; index += 1) {
      if (first.text[index] === '-') continue;
      const replacement = first.text[index] === '7' ? '8' : '7';
      const typed = first.text.slice(0, index) + replacement + first.text.slice(index + 1);
      await expectCode(readRecoveryKey(typed), 'invalid-recovery-key');
    }
  });

  it.each(['', 'ABCD', `${first.text}0`, first.text.replace(/^./, 'U'), first.text.slice(1)])(
    'refuses malformed input',
    async (typed) => {
      await expectCode(readRecoveryKey(typed), 'invalid-recovery-key');
    },
  );
});
