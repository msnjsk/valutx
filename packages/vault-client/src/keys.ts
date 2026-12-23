/** From what the user types to what the server gets. Keys and passwords stay in memory. */
import {
  type Argon2idParams,
  createKdfSalt,
  createVaultKey,
  CryptoError,
  KDF_PROFILES,
  type RecoveryKeys,
  rewrapVaultKey,
  unwrapVaultKey,
  type VaultKey,
  type VaultKeyId,
  type WrappingKey,
} from '@vaultx/crypto';
import type { Credentials, KdfParameters, Session } from '@vaultx/validation';
import { LocalError } from './errors.js';
import { readSeen } from './offline-copy.js';
import type { KdfReply, KdfRequest, KdfResults } from './kdf-worker.js';

export function toText(bytes: Uint8Array): string {
  let binary = '';
  // In parts: a function takes only so many arguments, and a note can be long.
  for (let start = 0; start < bytes.length; start += 8192) {
    binary += String.fromCharCode(...bytes.subarray(start, start + 8192));
  }
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

export const toBytes = (text: string): Uint8Array<ArrayBuffer> =>
  Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));

export interface PasswordKeys {
  /** Encoded for the request. Proves the password to the server and opens nothing. */
  authenticationKey: string;
  wrappingKey: WrappingKey;
}

/** One worker for each derivation; ending it releases its memory. Every app serves it at this path. */
async function runWorker<Use extends keyof KdfResults>(
  use: Use,
  password: string,
  salt: Uint8Array,
  params: Argon2idParams,
): Promise<KdfResults[Use]> {
  const worker = new Worker('/kdf-worker.js', { type: 'module' });
  const request: KdfRequest = { use, password, salt, params };
  const reply = await new Promise<KdfReply<Use>>((resolve, reject) => {
    worker.onmessage = ({ data }: MessageEvent<KdfReply<Use>>) => resolve(data);
    worker.onerror = () => reject(new CryptoError('unavailable'));
    worker.postMessage(request);
  }).finally(() => worker.terminate());
  if (!reply.ok) throw new CryptoError(reply.code);
  return reply.result;
}

async function derive(password: string, salt: Uint8Array, params: Argon2idParams) {
  const { authenticationKey, wrappingKey } = await runWorker('master', password, salt, params);
  const encoded = toText(authenticationKey);
  authenticationKey.fill(0);
  return { authenticationKey: encoded, wrappingKey };
}

/** For the password of a shared link. Never sent; see share.ts of the crypto package. */
export const sharePasswordKey = (password: string, salt: Uint8Array) =>
  runWorker('share', password, salt, KDF_PROFILES.standard);
/** For the password of a backup file. */
export const backupPasswordKey = (password: string, salt: Uint8Array, params: Argon2idParams) =>
  runWorker('backup', password, salt, params);

/** With the salt that the server names. The worker refuses parameters that are not on the list. */
export const passwordKeys = (password: string, { kdf, kdfSalt }: KdfParameters) =>
  derive(password, toBytes(kdfSalt), kdf);

export const vaultKeyId = (session: Pick<Session, 'user' | 'vault'>): VaultKeyId => ({
  userId: session.user.id,
  vaultId: session.vault.id,
  keyVersion: session.vault.keyVersion,
});

/** Fails with `decryption-failed` if the password was wrong. */
export async function openVault(session: Session, wrappingKey: WrappingKey): Promise<VaultKey> {
  // A key that was replaced must not come back (KEY_MANAGEMENT.md, section 6).
  const seen = await readSeen(session.vault.id);
  if (seen && session.vault.keyVersion < seen.keyVersion) throw new LocalError('old-key');
  return unwrapVaultKey(wrappingKey, vaultKeyId(session), toBytes(session.vault.wrappedVaultKey));
}

async function newPassword(password: string) {
  const kdf = { ...KDF_PROFILES.standard };
  const salt = createKdfSalt();
  const keys = await derive(password, salt, kdf);
  const { authenticationKey, wrappingKey } = keys;
  return { wrappingKey, credentials: { kdf, kdfSalt: toText(salt), authenticationKey } };
}

/** KEY_MANAGEMENT.md, section 2. The vault key is made here and nowhere else. */
export async function createAccountKeys(
  password: string,
  id: VaultKeyId,
): Promise<{ credentials: Credentials; vaultKey: VaultKey }> {
  const { credentials, wrappingKey } = await newPassword(password);
  // Opens the wrapped key once as a check.
  const { vaultKey, wrappedVaultKey } = await createVaultKey(wrappingKey, id);
  return { credentials: { ...credentials, wrappedVaultKey: toText(wrappedVaultKey) }, vaultKey };
}

/** The same vault key for a new password. `from` is the old password or the recovery key. */
export async function credentialsForNewPassword(
  from: WrappingKey,
  password: string,
  id: VaultKeyId,
  wrappedVaultKey: string,
): Promise<{ credentials: Credentials; vaultKey: VaultKey }> {
  // First, so that a wrong old password fails before the slow part.
  await unwrapVaultKey(from, id, toBytes(wrappedVaultKey));
  const { credentials, wrappingKey } = await newPassword(password);
  const wrapped = await rewrapVaultKey(from, wrappingKey, id, toBytes(wrappedVaultKey));
  // Checked before it replaces the only other copy.
  const vaultKey = await unwrapVaultKey(wrappingKey, id, wrapped);
  return { credentials: { ...credentials, wrappedVaultKey: toText(wrapped) }, vaultKey };
}

export async function wrapForRecovery(
  session: Session,
  from: WrappingKey,
  recovery: RecoveryKeys,
): Promise<{ recoveryAuthenticationKey: string; wrappedVaultKey: string }> {
  const id = vaultKeyId(session);
  const { wrappingKey, authenticationKey } = recovery;
  const wrapped = await rewrapVaultKey(
    from,
    wrappingKey,
    id,
    toBytes(session.vault.wrappedVaultKey),
  );
  await unwrapVaultKey(wrappingKey, id, wrapped);
  return {
    recoveryAuthenticationKey: toText(authenticationKey),
    wrappedVaultKey: toText(wrapped),
  };
}
