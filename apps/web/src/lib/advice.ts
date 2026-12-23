/** What each problem means and what to do about it. */
import type { Session } from '@vaultx/validation';
import { countOf, type HealthReport, OLD_AFTER_DAYS, type Problem, PROBLEMS } from './health';

export const ADVICE: Record<Problem, { title: string; text: string; onItem: string }> = {
  breached: {
    title: 'Compromised passwords',
    text: 'These passwords are in a public list of leaked passwords, which attackers try first. Change them now, wherever you use them.',
    onItem: 'This password is in a public list of leaked passwords. Change it now.',
  },
  weak: {
    title: 'Weak passwords',
    text: 'A computer can guess these quickly. Replace them with ones from the generator.',
    onItem: 'This password is easy to guess. Replace it with one from the generator.',
  },
  reused: {
    title: 'Reused passwords',
    text: 'If one of these accounts leaks, the others with the same password are open too. Give each its own password.',
    onItem: 'Another item uses the same password. Give each account its own.',
  },
  'insecure-url': {
    title: 'Insecure website addresses',
    text: 'These addresses start with http://, so what you type there can be read on the way. Use https:// if the website offers it.',
    onItem: 'The address starts with http://, so what you type there can be read on the way.',
  },
  duplicate: {
    title: 'Duplicate logins',
    text: 'The same account is saved more than once. Keep the entry that works and move the others to the trash.',
    onItem: 'This account is saved more than once.',
  },
  old: {
    title: 'Old passwords',
    text: `Not changed for more than ${OLD_AFTER_DAYS} days. A strong password that is used once does not become bad with age. Start with important accounts.`,
    onItem: `This password was not changed for more than ${OLD_AFTER_DAYS} days.`,
  },
  'no-password': {
    title: 'Logins without a password',
    text: 'Add the password. If the account has none, for example because you sign in through another service, nothing is missing.',
    onItem: 'No password is saved here.',
  },
  'no-username': {
    title: 'Logins without a username',
    text: 'Without a username or an email address you may not know later which account this is.',
    onItem: 'No username or email address is saved here.',
  },
};

export interface Recommendation {
  id: string;
  title: string;
  text: string;
  href: string;
  /** Number of items, for problems of the vault. */
  count?: number;
}

/** Most urgent first. */
export function recommendations(
  report: HealthReport,
  session: Pick<Session, 'twoFactorEnabled' | 'recoveryKeyCreatedAt'>,
): Recommendation[] {
  const account: Recommendation[] = [];
  if (!session.recoveryKeyCreatedAt) {
    account.push({
      id: 'recovery-key',
      title: 'Create a recovery key',
      text: 'Without one, a forgotten master password means a lost vault.',
      href: '/settings/recovery',
    });
  }
  if (!session.twoFactorEnabled) {
    account.push({
      id: 'two-factor',
      title: 'Turn on two-factor authentication',
      text: 'Then your master password alone is not enough to sign in on a new device.',
      href: '/settings/security',
    });
  }
  const items = PROBLEMS.filter((problem) => countOf(report, problem) > 0).map((problem) => ({
    id: problem,
    title: ADVICE[problem].title,
    text: ADVICE[problem].text,
    href: `/security#${problem}`,
    count: countOf(report, problem),
  }));
  const urgent = items.filter(({ id }) => ['breached', 'weak', 'reused'].includes(id));
  return [...urgent, ...account, ...items.filter((entry) => !urgent.includes(entry))];
}
