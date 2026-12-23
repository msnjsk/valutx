import { expect, it } from 'vitest';
import { parseRange } from './range-source.js';

const entry = `${'0A'.repeat(17)}F:12`;

it('reads a list and keeps the padding for the client', () => {
  const padding = `${'1'.repeat(35)}:0`;
  expect(parseRange(`${entry}\r\n${padding}`)).toEqual([entry, padding]);
});

it.each(['', '<html>Sign in to this network</html>', `${entry}\r\nother`, entry.toLowerCase()])(
  'refuses everything else: %j',
  (text) => expect(() => parseRange(text)).toThrow('Not a range'),
);
