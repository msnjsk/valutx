/** Random passwords and passphrases from the platform CSPRNG. */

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
  /** Further characters, as one more set. */
  custom?: string;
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

function pick<T>(values: readonly T[]): T {
  return values[randomInt(values.length)] as T;
}

function selectedSets(options: PasswordOptions): string[] {
  const names = Object.keys(CHARACTER_SETS) as (keyof typeof CHARACTER_SETS)[];
  const sets = names.filter((name) => options[name] ?? true).map((name) => CHARACTER_SETS[name]);
  // A character that is in two sets would be drawn twice as often, so each stays in one only.
  const seen = new Set(sets.join(''));
  const custom = [...new Set(options.custom)].filter((c) => !seen.has(c) && !/\s/.test(c)).join('');
  return [...sets, custom]
    .map((set) =>
      options.excludeAmbiguous
        ? [...set].filter((c) => !AMBIGUOUS_CHARACTERS.includes(c)).join('')
        : set,
    )
    .filter((set) => set.length > 0);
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
  const pool = [...sets.join('')];
  for (;;) {
    const password = Array.from({ length }, () => pick(pool)).join('');
    if (sets.every((set) => [...set].some((c) => password.includes(c)))) return password;
  }
}

/**
 * Upper bound on entropy, log2(pool^length). The one-of-each-set rule removes a little of it,
 * about one bit for the default sets at length 8 and a quarter of a bit at length 16.
 */
export function maximumEntropyBits(options: PasswordOptions): number {
  return options.length * Math.log2([...selectedSets(options).join('')].length);
}

export const MIN_WORDS = 3;
export const MAX_WORDS = 20;
/** The size of a diceware list. A shorter one would make weak passphrases without a sign of it. */
const MIN_LIST_SIZE = 7776;

export interface PassphraseOptions {
  /** The app supplies the list, so that this package stays small. */
  list: readonly string[];
  words: number;
  separator: string;
  capitalise?: boolean;
  /** Adds one digit to one of the words. Some websites ask for it. */
  digit?: boolean;
}

function checkPassphrase({ list, words }: PassphraseOptions): void {
  if (!Number.isInteger(words) || words < MIN_WORDS || words > MAX_WORDS) {
    throw new RangeError(`words must be an integer between ${MIN_WORDS} and ${MAX_WORDS}`);
  }
  if (new Set(list).size < MIN_LIST_SIZE || new Set(list).size !== list.length) {
    throw new RangeError('the word list is too short or has repeated words');
  }
}

export function generatePassphrase(options: PassphraseOptions): string {
  checkPassphrase(options);
  const words = Array.from({ length: options.words }, () => {
    const word = pick(options.list);
    return options.capitalise ? word.charAt(0).toUpperCase() + word.slice(1) : word;
  });
  if (options.digit) words[randomInt(words.length)] += String(randomInt(10));
  return words.join(options.separator);
}

/** From the words only: capitals and the separator are not random. */
export function passphraseEntropyBits(options: PassphraseOptions): number {
  checkPassphrase(options);
  const digit = options.digit ? Math.log2(10 * options.words) : 0;
  return options.words * Math.log2(options.list.length) + digit;
}
