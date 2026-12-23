/** Links to copies of items. docs/security/SHARING_FILES_BACKUP.md, section 1. */
import {
  createKdfSalt,
  createShareLink,
  CryptoError,
  decryptRecord,
  decryptShare,
  encryptRecord,
  encryptShare,
  readShareLink,
  type ShareLink,
  shareKeys,
  type VaultKey,
} from '@vaultx/crypto';
import {
  CONTENT_VERSION,
  type CreateShare,
  type OwnShare,
  type ShareContent,
  shareContentSchema,
  type SharedItem,
  shareInfoContentSchema,
  type ShareState,
  MAX_SHARE_BYTES,
} from '@vaultx/validation';
import {
  LocalError,
  sharePasswordKey,
  toBytes,
  toText,
  type VaultItem,
} from '@vaultx/vault-client';
import { api } from './api';

const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
const decode = (bytes: Uint8Array): unknown => JSON.parse(new TextDecoder().decode(bytes));

/** Folder, tags and times stay out. The key for one-time codes goes along only if it is wanted. */
export function sharedItem({ content }: VaultItem, withTotp: boolean): SharedItem {
  const { type, title, notes, customFields } = content;
  const values = Object.fromEntries(
    Object.entries(content.values).filter(([key]) => withTotp || key !== 'totp'),
  );
  return { type, title, values, notes, customFields };
}

export async function createShare(
  key: VaultKey,
  items: SharedItem[],
  options: Pick<CreateShare, 'oneTime' | 'hours'> & { password: string },
): Promise<string> {
  const id = crypto.randomUUID();
  const link = await createShareLink();
  const salt = createKdfSalt();
  const passwordKey = options.password ? await sharePasswordKey(options.password, salt) : undefined;
  const { shareKey, passwordAuthenticationKey } = await shareKeys(link, passwordKey);
  const content: ShareContent = { schemaVersion: CONTENT_VERSION, items };
  const bytes = encode(content);
  if (bytes.length > MAX_SHARE_BYTES) throw new LocalError('too-long');
  const info = { schemaVersion: CONTENT_VERSION, titles: items.map(({ title }) => title) };
  await api.createShare({
    id,
    accessToken: toText(link.accessToken),
    payload: toText(await encryptShare(shareKey, id, bytes)),
    info: toText(await encryptRecord(key, { purpose: 'share-info', recordId: id }, encode(info))),
    keyVersion: key.keyVersion,
    oneTime: options.oneTime,
    hours: options.hours,
    password: passwordAuthenticationKey
      ? { salt: toText(salt), authenticationKey: toText(passwordAuthenticationKey) }
      : null,
  });
  // Browsers do not send the part after "#".
  return `${window.location.origin}/s#${id}.${link.text}`;
}

/** Undefined for an entry that does not open. */
export async function shareTitles(
  key: VaultKey,
  { id, info }: OwnShare,
): Promise<string[] | undefined> {
  try {
    const record = { purpose: 'share-info', recordId: id } as const;
    return shareInfoContentSchema.parse(decode(await decryptRecord(key, record, toBytes(info))))
      .titles;
  } catch {
    return undefined;
  }
}

// ---------------------------------------------------------------- For the person with the link

export interface ReceivedLink {
  id: string;
  link: ShareLink;
  state: ShareState;
}
export async function lookAtLink(hash: string): Promise<ReceivedLink> {
  const [, id, secret] = /^#?([\da-f-]{36})\.([\w-]{43})$/.exec(hash) ?? [];
  if (!id || !secret) throw new LocalError('no-link');
  const link = await readShareLink(secret).catch(() => {
    throw new LocalError('no-link');
  });
  return { id, link, state: await api.lookAtShare(id, toText(link.accessToken)) };
}

export async function openLink(
  { id, link, state }: ReceivedLink,
  password: string,
): Promise<SharedItem[]> {
  const passwordKey =
    state.passwordSalt === null
      ? undefined
      : await sharePasswordKey(password, toBytes(state.passwordSalt));
  const { shareKey, passwordAuthenticationKey } = await shareKeys(link, passwordKey);
  const payload = await api.openShare(id, {
    accessToken: toText(link.accessToken),
    passwordAuthenticationKey: passwordAuthenticationKey ? toText(passwordAuthenticationKey) : null,
  });
  const bytes = await decryptShare(shareKey, id, toBytes(payload)).catch(() => {
    throw new LocalError('damaged-file');
  });
  const result = shareContentSchema.safeParse(decode(bytes));
  bytes.fill(0);
  if (!result.success) throw new CryptoError('unsupported-envelope');
  return result.data.items;
}
