/**
 * Runs on this device. The server never sees the password, so it cannot enforce this rule.
 * Threat T1: a stolen database can be searched offline, and only the password protects then.
 */
import { ZxcvbnFactory } from '@zxcvbn-ts/core';
import * as common from '@zxcvbn-ts/language-common';
import * as english from '@zxcvbn-ts/language-en';

export const MIN_LENGTH = 12;
/** Estimated guesses as a power of ten. Four random words are about 15. */
export const MIN_GUESSES_LOG10 = 12;
const MAX_CHECKED_LENGTH = 128;

const estimator = new ZxcvbnFactory({
  dictionary: { ...common.dictionary, ...english.dictionary },
  graphs: common.adjacencyGraphs,
});

export interface Strength {
  accepted: boolean;
  /** 0 to 1, where 1 is the accepted minimum. */
  progress: number;
  text: string;
}

/** Estimated guesses as a power of ten. */
export const guessesLog10 = (password: string, words: string[] = []): number =>
  estimator.check(password.slice(0, MAX_CHECKED_LENGTH), words).guessesLog10;

export function strengthOf(password: string, email: string): Strength {
  if (password.length < MIN_LENGTH) {
    const progress = (password.length / MIN_LENGTH) * 0.4;
    return { accepted: false, progress, text: `At least ${MIN_LENGTH} characters.` };
  }
  const words = ['vaultx', email, ...email.split(/[@._+-]/)].filter((word) => word.length > 2);
  const progress = Math.min(1, guessesLog10(password, words) / MIN_GUESSES_LOG10);
  if (progress < 1) {
    const text = 'Too easy to guess. Add more words that do not belong together.';
    return { accepted: false, progress, text };
  }
  return { accepted: true, progress, text: 'Hard to guess.' };
}
