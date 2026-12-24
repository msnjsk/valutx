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

export const accountDeleted = (): Message => ({
  subject: 'Your VaultX account was deleted',
  text: lines(
    'Your account and your vault were deleted from the server, together with all files and shared links.',
    'This cannot be undone. Copies in older server backups stay encrypted and are removed with those backups.',
    'If this was not you, somebody knows your master password. Change the passwords that were stored in the vault.',
  ),
});

export const shareOpened = (origin: string): Message => ({
  subject: 'A link you shared with VaultX was opened',
  text: lines(
    'Somebody opened a link that you shared, for the first time.',
    `You can see when, and revoke it: ${origin}/shares`,
    'If you did not expect this, revoke the link and change the passwords in it.',
  ),
});

export const contactAdded = (days: number): Message => ({
  subject: 'You named an emergency contact in VaultX',
  text: lines(
    `An emergency contact can now ask to read your vault. If you do not answer, access is given after ${days} ${days === 1 ? 'day' : 'days'}.`,
    NOT_YOU,
  ),
});

export const namedAsContact = (origin: string): Message => ({
  subject: 'You are an emergency contact in VaultX',
  text: lines(
    'Somebody named you as emergency contact. In an emergency you can ask to read their vault.',
    `You can see who it is, and leave: ${origin}/settings/recovery`,
  ),
});

export const contactLost = (): Message => ({
  subject: 'You have one emergency contact less in VaultX',
  text: lines(
    'One of your emergency contacts no longer takes part and can no longer ask for access.',
  ),
});

/** The contact's address is what the owner needs to decide. It comes from the account, not from input. */
export const emergencyRequested = (origin: string, contact: string, until: Date): Message => ({
  subject: 'Emergency access to your VaultX vault was requested',
  text: lines(
    `${contact} asked to read your vault.`,
    `If you do nothing, access is given on ${until.toISOString().slice(0, 16).replace('T', ' ')} UTC.`,
    `To refuse or allow it: ${origin}/settings/recovery`,
  ),
});

export const emergencyReleased = (origin: string): Message => ({
  subject: 'Your emergency contact can now read your VaultX vault',
  text: lines(
    'The waiting time has ended without an answer from you.',
    `To end the access: ${origin}/settings/recovery`,
  ),
});

export const emergencyOpen = (origin: string): Message => ({
  subject: 'You can now read a vault in VaultX as emergency contact',
  text: lines(
    'Your request for emergency access was granted.',
    `Open it: ${origin}/settings/recovery`,
  ),
});
