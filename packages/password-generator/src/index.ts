/**
 * Random password generation from the platform CSPRNG.
 * Passphrases, strength estimation and the generator screen belong to Phase 4.
 */

export const CHARACTER_SETS = {
  lowercase: 'abcdefghijklmnopqrstuvwxyz',
  uppercase: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
  digits: '0123456789',
  symbols: '!@#$%^&*()-_=+[]{};:,.?/',
} as const;

export const AMBIGUOUS_CHARACTERS = 'Il1O0o';
export const MIN_PASSWORD_LENGTH = 8;
export const MAX_PASSWORD_LENGTH = 256;

export interface PasswordOptions {
  length: number;
  lowercase?: boolean;
  uppercase?: boolean;
  digits?: boolean;
  symbols?: boolean;
  excludeAmbiguous?: boolean;
}

/** Fills the array with random values. Injectable only so tests can check bias handling. */
export type RandomSource = (buffer: Uint32Array<ArrayBuffer>) => void;

const systemRandom: RandomSource = (buffer) => {
  globalThis.crypto.getRandomValues(buffer);
};

/** Uniform integer in [0, bound). Rejection sampling: a plain modulo would favour low values. */
export function randomInt(bound: number, random: RandomSource = systemRandom): number {
  if (!Number.isInteger(bound) || bound < 1 || bound > 2 ** 32) {
    throw new RangeError('bound must be an integer between 1 and 2^32');
  }
  const limit = 2 ** 32 - (2 ** 32 % bound);
  const buffer = new Uint32Array(1);
  for (;;) {
    random(buffer);
    const value = buffer[0] as number;
    if (value < limit) return value % bound;
  }
}

function pick(characters: string): string {
  return characters.charAt(randomInt(characters.length));
}

function selectedSets(options: PasswordOptions): string[] {
  const names = Object.keys(CHARACTER_SETS) as (keyof typeof CHARACTER_SETS)[];
  return names
    .filter((name) => options[name] ?? true)
    .map((name) =>
      options.excludeAmbiguous
        ? [...CHARACTER_SETS[name]].filter((c) => !AMBIGUOUS_CHARACTERS.includes(c)).join('')
        : CHARACTER_SETS[name],
    );
}

/** Generates a password holding at least one character from every enabled set. */
export function generatePassword(options: PasswordOptions): string {
  const { length } = options;
  if (!Number.isInteger(length) || length < MIN_PASSWORD_LENGTH || length > MAX_PASSWORD_LENGTH) {
    throw new RangeError(
      `length must be an integer between ${MIN_PASSWORD_LENGTH} and ${MAX_PASSWORD_LENGTH}`,
    );
  }
  const sets = selectedSets(options);
  if (sets.length === 0) throw new RangeError('enable at least one character set');

  // Draw whole passwords until one satisfies every set. Unlike forcing one character per set and
  // shuffling, this keeps the result uniform over all passwords that meet the constraint.
  const pool = sets.join('');
  for (;;) {
    const password = Array.from({ length }, () => pick(pool)).join('');
    if (sets.every((set) => [...password].some((c) => set.includes(c)))) return password;
  }
}

/**
 * Upper bound on entropy, log2(pool^length). The one-of-each-set rule removes a little of it,
 * about one bit for the default sets at length 8 and a quarter of a bit at length 16.
 */
export function maximumEntropyBits(options: PasswordOptions): number {
  return options.length * Math.log2(selectedSets(options).join('').length);
}
