/** Emergency contacts. docs/security/SHARING_FILES_BACKUP.md, section 4. */
import { ApiError, type Proof } from '@vaultx/api-client';
import {
  contactFingerprint,
  createContactKeys,
  decryptRecord,
  encryptRecord,
  openAsContact,
  ownContactFingerprint,
  type VaultKey,
  wrapForContact,
  type WrappingKey,
} from '@vaultx/crypto';
import {
  type ContactContent,
  contactContentSchema,
  CONTENT_VERSION,
  type Emergency,
  type Session,
  type WAITING_DAYS,
} from '@vaultx/validation';
import {
  LocalError,
  toBytes,
  toText,
  type VaultApi,
  vaultKeyId,
  VaultStore,
} from '@vaultx/vault-client';
import { api } from './api';

export async function agreeToBeContact(session: Session, key: VaultKey, proof: Proof) {
  const { publicKey, sealedPrivateKey } = await createContactKeys(key, session.user.id);
  await api.createContactKey({
    ...proof,
    publicKey: toText(publicKey),
    sealedPrivateKey: toText(sealedPrivateKey),
    keyVersion: key.keyVersion,
  });
}

/** The code to read out. Fails if the server names a public key that is not the own one. */
export const ownCode = (
  session: Session,
  key: VaultKey,
  { publicKey, sealedPrivateKey }: NonNullable<Emergency['ownKey']>,
): Promise<string> =>
  ownContactFingerprint(
    { vaultKey: key, userId: session.user.id, sealedPrivateKey: toBytes(sealedPrivateKey) },
    toBytes(publicKey),
  ).catch(() => {
    throw new LocalError('false-key');
  });

export interface Candidate {
  userId: string;
  email: string;
  publicKey: string;
  /** To be compared with what the person reads out. */
  code: string;
}
export async function findContact(email: string): Promise<Candidate> {
  const address = email.trim().toLowerCase();
  const { userId, publicKey } = await api.findContact(address);
  const code = await contactFingerprint(userId, toBytes(publicKey));
  return { userId, email: address, publicKey, code };
}

/** Only after the user has confirmed that the codes are the same. */
export async function nameContact(
  session: Session,
  key: VaultKey,
  candidate: Candidate,
  waitingDays: (typeof WAITING_DAYS)[number],
  { proof, wrappingKey }: { proof: Proof; wrappingKey: WrappingKey },
): Promise<void> {
  const { userId, email, publicKey } = candidate;
  const id = crypto.randomUUID();
  const wrappedVaultKey = await wrapForContact(
    wrappingKey,
    vaultKeyId(session),
    toBytes(session.vault.wrappedVaultKey),
    toBytes(publicKey),
  );
  const content: ContactContent = { schemaVersion: CONTENT_VERSION, userId, email, publicKey };
  const record = { purpose: 'emergency-contact', recordId: id } as const;
  const bytes = new TextEncoder().encode(JSON.stringify(content));
  await api.addContact({
    ...proof,
    id,
    contactUserId: userId,
    publicKey,
    wrappedVaultKey: toText(wrappedVaultKey),
    contact: toText(await encryptRecord(key, record, bytes)),
    keyVersion: key.keyVersion,
    waitingDays,
  });
}

/** From the own encrypted entry, not from the server. Undefined if it does not open. */
export async function contactEmail(
  key: VaultKey,
  { id, contact }: Emergency['contacts'][number],
): Promise<string | undefined> {
  try {
    const record = { purpose: 'emergency-contact', recordId: id } as const;
    const bytes = await decryptRecord(key, record, toBytes(contact));
    return contactContentSchema.parse(JSON.parse(new TextDecoder().decode(bytes))).email;
  } catch {
    return undefined;
  }
}

const refuse = () =>
  Promise.reject(new ApiError(403, 'forbidden', 'A released vault can only be read'));

/**
 * The vault of somebody else, for reading. It has no offline copy, and every way of changing it is
 * closed here as well as at the server.
 */
export async function openReleasedVault(
  session: Session,
  key: VaultKey,
  sealedPrivateKey: string,
  entryId: string,
): Promise<{ store: VaultStore; vaultKey: VaultKey }> {
  const { ownerId, vaultId, keyVersion, wrappedVaultKey } = await api.openReleased(entryId);
  const vaultKey = await openAsContact(
    { vaultKey: key, userId: session.user.id, sealedPrivateKey: toBytes(sealedPrivateKey) },
    { userId: ownerId, vaultId, keyVersion },
    toBytes(wrappedVaultKey),
  ).catch(() => {
    throw new LocalError('damaged-file');
  });
  const reader: VaultApi = {
    vaultChanges: (since) => api.releasedChanges(entryId, since),
    changeVault: refuse,
    passwordHistory: refuse,
    allPasswordHistory: refuse,
  };
  return { store: new VaultStore(reader, vaultKey, keyVersion), vaultKey };
}
