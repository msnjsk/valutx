/** Texts for the list of notifications. They never name an item, a person or a password. */
import type { NotificationType } from '@vaultx/validation';
import type { VaultSnapshot } from '@vaultx/vault-client';
import { countOf, type HealthReport } from './health';

interface Text {
  text: string;
  href: string;
}
const SESSIONS = '/settings/sessions';
const RECOVERY = '/settings/recovery';
export const NOTICES: Record<NotificationType, Text> = {
  'device.added': { text: 'A new device has signed in.', href: '/settings/devices' },
  'password.changed': { text: 'Your master password was changed.', href: SESSIONS },
  'two_factor.enabled': { text: 'Two-factor authentication was turned on.', href: SESSIONS },
  'two_factor.disabled': { text: 'Two-factor authentication was turned off.', href: SESSIONS },
  'recovery_key.created': { text: 'A recovery key was created.', href: RECOVERY },
  'recovery_key.removed': { text: 'The recovery key was removed.', href: RECOVERY },
  'recovery_key.used': { text: 'The recovery key was used.', href: SESSIONS },
  'share.opened': { text: 'A link you shared was opened.', href: '/shares' },
  'emergency.named': { text: 'Somebody named you as emergency contact.', href: RECOVERY },
  'emergency.unnamed': { text: 'An emergency contact has ended.', href: RECOVERY },
  'emergency.requested': {
    text: 'An emergency contact asks for your vault. Answer if you do not want that.',
    href: RECOVERY,
  },
  'emergency.allowed': { text: 'You can now read a vault as emergency contact.', href: RECOVERY },
  'emergency.refused': { text: 'Your emergency access was refused or ended.', href: RECOVERY },
  'emergency.released': {
    text: 'The waiting time has ended. Your emergency contact can read your vault.',
    href: RECOVERY,
  },
  'emergency.opened': { text: 'Your emergency contact has opened your vault.', href: RECOVERY },
};
export const noticeOf = (type: string): Text =>
  NOTICES[type as NotificationType] ?? {
    text: 'Something happened in your account.',
    href: SESSIONS,
  };

/** Found on this device. The server never hears of them. They go away when they are settled. */
export function localNotices(
  report: HealthReport | undefined,
  { stale, status, refused }: Pick<VaultSnapshot, 'stale' | 'status' | 'refused'>,
): (Text & { id: string })[] {
  const notices: (Text & { id: string })[] = [];
  if (refused) {
    notices.push({
      id: 'refused',
      text: 'The server does not accept your latest changes.',
      href: '/settings/sync',
    });
  } else if (stale || status === 'failed') {
    notices.push({
      id: 'stale',
      text: 'The last sync did not work, because the server cannot be reached.',
      href: '/settings/sync',
    });
  }
  const passwords = (number: number) => (number === 1 ? '1 password' : `${number} passwords`);
  for (const [problem, text] of [
    ['breached', 'in a public list of leaked passwords'],
    ['weak', 'easy to guess'],
    ['reused', 'used more than once'],
  ] as const) {
    const number = report ? countOf(report, problem) : 0;
    if (number === 0) continue;
    notices.push({
      id: problem,
      text: `${passwords(number)} ${number === 1 ? 'is' : 'are'} ${text}.`,
      href: `/security#${problem}`,
    });
  }
  return notices;
}
