import { ApiError } from '@vaultx/api-client';
import { CryptoError, type CryptoErrorCode } from '@vaultx/crypto';
import type { AuthErrorCode } from '@vaultx/validation';

const LOCAL = {
  'too-long': 'This is too long to be saved. Shorten the notes or the custom fields.',
  'not-valid': 'Something in this form cannot be saved. Check the name and the fields.',
  'no-clipboard': 'The browser did not allow copying.',
  'damaged-file': 'This is damaged or not complete. Nothing of it was used.',
  'no-backup': 'This is not a backup file of VaultX.',
  'newer-backup': 'This backup comes from a newer version of VaultX.',
  'no-link': 'This link is not complete. Copy all of it, including the part after “#”.',
  'false-key':
    'The server shows a contact key that is not yours. Do not read out any code, and contact the administrator.',
  unsent: 'Some changes are only on this device.',
  'old-key':
    'The server sent an older key for this vault than before. For your protection, the vault stays closed. Contact the administrator.',
} as const;
/** Found on this device, before anything was sent. */
export class LocalError extends Error {
  constructor(readonly code: keyof typeof LOCAL) {
    super(code);
    this.name = 'LocalError';
  }
}

const API: Record<AuthErrorCode, string> = {
  invalid_credentials: 'The email address or the password is wrong.',
  second_factor_required: 'Enter the code from your authenticator app.',
  invalid_code: 'This code is wrong or was already used. Wait for the next one.',
  link_invalid: 'This link has expired or was already used. Ask for a new one.',
  account_exists: 'There is already an account with this address. Sign in instead.',
  registration_unavailable: 'New accounts cannot be created on this server at the moment.',
  recovery_expired: 'This took too long, or the recovery key was changed. Start again.',
  not_signed_in: 'Your session has ended. Sign in again.',
  too_many_attempts: 'Too many attempts.',
  outdated: 'This was changed in another place in the meantime. Reload the page and try again.',
  vault_closed: 'This server does not store vault items yet.',
  breach_check_unavailable: 'The service for the breach check cannot be reached. Try again later.',
  vault_full:
    'The vault has reached the limit of this server. Delete large or old entries permanently first.',
  storage_full: 'There is no space for more files. Delete some first.',
  file_too_large: 'This file is larger than this server allows.',
  share_unavailable:
    'This link does not work. It has expired, was revoked or used already, or is not complete.',
  share_password_wrong: 'The password for this link is wrong.',
  contact_unavailable:
    'Nobody with this address can be named. The person needs an account on this server and has to agree to be a contact first.',
};
const CRYPTO: Record<CryptoErrorCode, string> = {
  'decryption-failed': 'The password is wrong.',
  'invalid-recovery-key': 'The recovery key has a typing error. Compare each group.',
  'unsupported-kdf':
    'The server asked for weak or unknown security settings. For your protection, nothing was sent. Contact the administrator.',
  'unsupported-envelope': 'The server sent key data that this version cannot read.',
  'invalid-input': 'This password cannot be used.',
  unavailable:
    'This browser cannot run the encryption. Open VaultX with HTTPS in a current browser.',
};

/** For a code without its error. */
export const errorCodeText = (code: string) =>
  code in API ? API[code as AuthErrorCode] : 'The server did not accept the request.';

/** Fixed texts only: an error must never show what was typed. */
export function errorText(error: unknown): string {
  if (error instanceof LocalError) return LOCAL[error.code];
  if (error instanceof CryptoError) return CRYPTO[error.code];
  if (error instanceof ApiError) {
    if (error.code in API) {
      const text = API[error.code as AuthErrorCode];
      if (!error.retryAfterSeconds) return text;
      const minutes = Math.ceil(error.retryAfterSeconds / 60);
      return `${text} Try again in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`;
    }
    if (error.status === 429) return 'Too many requests. Wait a minute and try again.';
    if (error.status >= 500) return 'The server has a problem. Try again later.';
    return 'The server did not accept the request.';
  }
  return 'The server cannot be reached. Check your connection.';
}

export const hasCode = (error: unknown, code: AuthErrorCode) =>
  error instanceof ApiError && error.code === code;
