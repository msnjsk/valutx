import { expect, it } from 'vitest';
import { breachFingerprint } from './breach.js';

// FIPS 180 example "abc", the empty text, and the example of the Pwned Passwords documentation.
it.each([
  ['abc', 'A9993E364706816ABA3E25717850C26C9CD0D89D'],
  ['', 'DA39A3EE5E6B4B0D3255BFEF95601890AFD80709'],
  ['password', '5BAA61E4C9B93F3F0682250B6CF8331B7EE68FD8'],
])('splits the SHA-1 of "%s" after five digits', async (password, hash) => {
  expect(await breachFingerprint(password)).toEqual({
    prefix: hash.slice(0, 5),
    suffix: hash.slice(5),
  });
});

it('uses UTF-8', async () => {
  const [composed, decomposed] = await Promise.all(['é', 'e\u0301'].map(breachFingerprint));
  expect(composed).not.toEqual(decomposed);
  expect(`${composed?.prefix}${composed?.suffix}`).toMatch(/^[0-9A-F]{40}$/);
});
