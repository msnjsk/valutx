/** Large word lists, loaded only where they are needed. All checks run on this device. */
export type Rating = 'Weak' | 'Fair' | 'Strong';

/** The EFF list for dice: 7776 words. */
export async function loadWords(): Promise<readonly string[]> {
  const { dictionary } = await import('@zxcvbn-ts/language-common');
  return dictionary['diceware-common'] as string[];
}
export async function ratePassword(password: string): Promise<Rating> {
  const { guessesLog10 } = await import('./password-strength');
  const power = guessesLog10(password);
  return power < 8 ? 'Weak' : power < 12 ? 'Fair' : 'Strong';
}
