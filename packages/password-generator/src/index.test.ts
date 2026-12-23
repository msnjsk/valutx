import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AMBIGUOUS_CHARACTERS,
  CHARACTER_SETS,
  generatePassword,
  maximumEntropyBits,
  randomInt,
} from './index.js';

afterEach(() => vi.restoreAllMocks());

describe('randomInt', () => {
  it('rejects values above the largest multiple of the bound instead of wrapping them', () => {
    const values = [2 ** 32 - 1, 7];
    const random = vi.fn((buffer: Uint32Array) => {
      buffer[0] = values.shift() as number;
    });
    expect(randomInt(10, random)).toBe(7);
    expect(random).toHaveBeenCalledTimes(2);
  });

  it('is uniform (chi-squared, 9 degrees of freedom, p < 1e-6)', () => {
    const counts = new Array<number>(10).fill(0);
    const draws = 50_000;
    for (let i = 0; i < draws; i++) {
      const value = randomInt(10);
      counts[value] = (counts[value] ?? 0) + 1;
    }
    const expected = draws / 10;
    const chi2 = counts.reduce((sum, n) => sum + (n - expected) ** 2 / expected, 0);
    expect(chi2).toBeLessThan(45.1);
  });

  it.each([0, -1, 1.5, 2 ** 32 + 1, Number.NaN])('rejects bound %s', (bound) => {
    expect(() => randomInt(bound)).toThrow(RangeError);
  });
});

describe('generatePassword', () => {
  it('has the requested length and every enabled set, even at minimum length', () => {
    for (let i = 0; i < 500; i++) {
      const password = generatePassword({ length: 8 });
      expect(password).toHaveLength(8);
      for (const set of Object.values(CHARACTER_SETS)) {
        expect([...password].some((c) => set.includes(c))).toBe(true);
      }
    }
  });

  it('uses only enabled sets and honours the ambiguity filter', () => {
    const password = generatePassword({ length: 256, symbols: false, excludeAmbiguous: true });
    expect(password).toMatch(/^[a-zA-Z0-9]+$/);
    expect([...password].some((c) => AMBIGUOUS_CHARACTERS.includes(c))).toBe(false);
  });

  it('never touches Math.random', () => {
    const insecure = vi.spyOn(Math, 'random');
    generatePassword({ length: 32 });
    expect(insecure).not.toHaveBeenCalled();
  });

  it('does not repeat', () => {
    const seen = new Set(Array.from({ length: 1000 }, () => generatePassword({ length: 16 })));
    expect(seen.size).toBe(1000);
  });

  it.each([7, 257, 12.5])('rejects length %s', (length) => {
    expect(() => generatePassword({ length })).toThrow(RangeError);
  });

  it('rejects an empty character pool', () => {
    const none = { lowercase: false, uppercase: false, digits: false, symbols: false };
    expect(() => generatePassword({ length: 12, ...none })).toThrow(/at least one/);
  });
});

it('computes maximum entropy from the pool size', () => {
  const digitsOnly = { lowercase: false, uppercase: false, symbols: false };
  expect(maximumEntropyBits({ length: 10, ...digitsOnly })).toBeCloseTo(33.22, 2);
});
