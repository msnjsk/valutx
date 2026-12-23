import type { Mail } from './mailer.js';

type Message = Omit<Mail, 'to'>;
const lines = (...text: string[]) => text.join('\n\n');
const NOT_YOU =
  'If this was not you, sign in, change your master password and check your devices in the settings.';

/** The token is in the fragment, which browsers do not send to servers or in referrers. */
export const confirmAddress = (origin: string, token: string): Message => ({
  subject: 'Confirm your email address for VaultX',
  text: lines(
    'Someone asked to create a VaultX account with this address. To continue, open this link within one hour:',
    `${origin}/register#token=${token}`,
    'If this was not you, ignore this message. No account has been created.',
  ),
});

export const accountExists = (origin: string): Message => ({
  subject: 'You already have a VaultX account',
  text: lines(
    'Someone asked to create a VaultX account with this address, but you already have one.',
    `Sign in: ${origin}/login`,
    'If this was not you, you can ignore this message.',
  ),
});

export const newDevice = (device: string): Message => ({
  subject: 'New sign-in to VaultX',
  text: lines(`Your account was used on a new device: ${device}.`, NOT_YOU),
});

export const passwordChanged = (): Message => ({
  subject: 'Your VaultX master password was changed',
  text: lines('The master password was changed and all other sessions were ended.', NOT_YOU),
});

export const recoveryUsed = (): Message => ({
  subject: 'Your VaultX recovery key was used',
  text: lines(
    'The recovery key was used to set a new master password. All sessions were ended, and the used recovery key no longer works.',
    'If this was not you, someone else has your recovery key and access to your vault. Change the passwords that are stored in it.',
  ),
});

export const twoFactorChanged = (enabled: boolean): Message => ({
  subject: `Two-factor authentication was turned ${enabled ? 'on' : 'off'}`,
  text: lines(`Two-factor authentication is now ${enabled ? 'on' : 'off'} for VaultX.`, NOT_YOU),
});

export const recoveryKeyChanged = (created: boolean): Message => ({
  subject: `A VaultX recovery key was ${created ? 'created' : 'removed'}`,
  text: lines(
    created
      ? 'A recovery key was created. It can open the vault without the master password. An older one no longer works.'
      : 'The recovery key was removed. Without the master password the vault can no longer be opened.',
    NOT_YOU,
  ),
});
