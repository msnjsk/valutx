/**
 * What is inside the ciphertext of items, folders, tags and history entries.
 * Clients only: the API must never use this, because it never sees these values.
 * docs/security/ENCRYPTION_ARCHITECTURE.md, section 5.
 */
import { VAULT_ITEM_TYPES, type VaultItemType } from '@vaultx/shared-types';
import { z } from 'zod';

export const CONTENT_VERSION = 1;

export interface ItemField {
  key: string;
  label: string;
  kind: 'text' | 'email' | 'url' | 'date' | 'multiline' | 'secret' | 'password' | 'totp';
  /** Offered values. Others are allowed as well. */
  options?: readonly string[];
}
const field = (
  key: string,
  label: string,
  kind: ItemField['kind'] = 'text',
  options?: readonly string[],
): ItemField => ({ key, label, kind, ...(options ? { options } : {}) });

/** The forms, the detail view and the check of decrypted data all follow this table. */
export const ITEM_FIELDS: Record<VaultItemType, readonly ItemField[]> = {
  login: [
    field('url', 'Website address', 'url'),
    field('username', 'Username'),
    field('email', 'Email', 'email'),
    field('password', 'Password', 'password'),
    field('totp', 'One-time code key', 'totp'),
  ],
  'secure-note': [],
  card: [
    field('cardholder', 'Name on card'),
    field('number', 'Card number', 'secret'),
    field('expiryMonth', 'Expiry month'),
    field('expiryYear', 'Expiry year'),
    field('cvv', 'Security code', 'secret'),
    field('billingAddress', 'Billing address', 'multiline'),
  ],
  identity: [
    field('fullName', 'Full name'),
    field('dateOfBirth', 'Date of birth', 'date'),
    field('email', 'Email', 'email'),
    field('phone', 'Phone'),
    field('address', 'Address', 'multiline'),
    field('nationalId', 'National ID number', 'secret'),
    field('passportNumber', 'Passport number', 'secret'),
    field('passportCountry', 'Passport country'),
    field('passportExpiry', 'Passport expiry date', 'date'),
  ],
  wifi: [
    field('network', 'Network name'),
    field('password', 'Password', 'password'),
    field('security', 'Security type', 'text', ['WPA3', 'WPA2', 'WPA', 'WEP', 'None']),
  ],
  'api-credential': [
    field('apiKey', 'API key', 'secret'),
    field('clientId', 'Client ID'),
    field('clientSecret', 'Client secret', 'secret'),
    field('endpoint', 'Endpoint', 'url'),
  ],
  'software-license': [
    field('licenseKey', 'License key', 'secret'),
    field('purchasedFrom', 'Purchased from'),
    field('orderNumber', 'Order number'),
    field('purchaseDate', 'Purchase date', 'date'),
    field('expiryDate', 'Expiry date', 'date'),
  ],
};
export const isHidden = ({ kind }: ItemField) =>
  kind === 'secret' || kind === 'password' || kind === 'totp';
/** The field whose old values go into the history. */
export const passwordFieldOf = (type: VaultItemType) =>
  ITEM_FIELDS[type].find(({ kind }) => kind === 'password')?.key;

const id = z.uuid();
const time = z.iso.datetime();
const version = z.literal(CONTENT_VERSION);
export const MAX_FIELD_LENGTH = 10_000;
export const MAX_NOTES_LENGTH = 50_000;
export const MAX_NAME_LENGTH = 200;
const name = z.string().trim().min(1).max(MAX_NAME_LENGTH);

export const itemContentSchema = z
  .strictObject({
    schemaVersion: version,
    type: z.enum(VAULT_ITEM_TYPES),
    title: name,
    favourite: z.boolean(),
    /** Keys of ITEM_FIELDS. Empty fields are left out. */
    values: z.record(z.string(), z.string().min(1).max(MAX_FIELD_LENGTH)),
    notes: z.string().max(MAX_NOTES_LENGTH),
    customFields: z
      .array(
        z.strictObject({
          label: name,
          value: z.string().max(MAX_FIELD_LENGTH),
          hidden: z.boolean(),
        }),
      )
      .max(50),
    /** These decide, not the copies that the server keeps (D9). */
    folderId: id.nullable(),
    tagIds: z.array(id).max(50),
    modifiedAt: time,
    /** Set by the client whenever the password field changes. Missing in items from before Phase 5. */
    passwordChangedAt: time.exactOptional(),
    /** This item is the second version of another one that was changed in two places. */
    conflictOf: id.exactOptional(),
  })
  .refine(({ type, values }) =>
    Object.keys(values).every((key) => ITEM_FIELDS[type].some((entry) => entry.key === key)),
  );
export type ItemContent = z.infer<typeof itemContentSchema>;

export const folderContentSchema = z.strictObject({
  schemaVersion: version,
  name,
  parentId: id.nullable(),
  modifiedAt: time,
});
export type FolderContent = z.infer<typeof folderContentSchema>;

export const tagContentSchema = z.strictObject({
  schemaVersion: version,
  name,
  modifiedAt: time,
});
export type TagContent = z.infer<typeof tagContentSchema>;

export const historyContentSchema = z.strictObject({
  schemaVersion: version,
  itemId: id,
  password: z.string().max(MAX_FIELD_LENGTH),
  /** When it stopped being the current password. */
  replacedAt: time,
});
export type HistoryContent = z.infer<typeof historyContentSchema>;
