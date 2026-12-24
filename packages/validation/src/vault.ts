/** Contract of /vault. The server sees ids, relations, times and envelopes, never content. */
import { z } from 'zod';

const uuid = z.uuid().toLowerCase();
const timestamp = z.iso.datetime();
const revision = z.int().min(0);

/** Largest content of one record, before padding and encryption. */
export const MAX_CONTENT_BYTES = 250 * 1024;
/** Padding adds up to 4 KiB, the envelope 82 bytes, base64url a third. */
const MAX_ENVELOPE_LENGTH = Math.ceil(((MAX_CONTENT_BYTES + 4096 + 82) * 4) / 3);
/** An envelope of format version 1, suite 1: its first two bytes are 01 01. */
const envelope = z
  .string()
  .min(100)
  .max(MAX_ENVELOPE_LENGTH)
  .regex(/^AQ[E-H][\w-]+$/);

export const MAX_CHANGES = 100;
/** nginx allows a little more. Clients split larger sets of changes. */
export const MAX_REQUEST_BYTES = 1_500_000;
/** Limits for one vault. They stop one account from filling the server. */
export const VAULT_LIMITS = { item: 10_000, folder: 1_000, tag: 1_000 } as const;
/** With old passwords and the empty rows that deleted records leave for other devices. */
export const MAX_VAULT_ROWS = 500_000;
export const MAX_FOLDER_DEPTH = 10;

const oldPassword = z.strictObject({ id: uuid, ciphertext: envelope });
export const MAX_OLDER_HISTORY = 50;

/** 0 for a new record, otherwise the revision that the client has seen. */
const target = { id: uuid, expectedRevision: revision };
export const vaultChangeSchema = z.discriminatedUnion('op', [
  z.strictObject({
    op: z.literal('put-item'),
    ...target,
    ciphertext: envelope,
    folderId: uuid.nullable(),
    tagIds: z.array(uuid).max(50),
    /** The password that this change replaces. */
    history: oldPassword.optional(),
    /** Only from a backup: earlier ones, oldest first. */
    olderHistory: z.array(oldPassword).max(MAX_OLDER_HISTORY).optional(),
  }),
  z.strictObject({
    op: z.literal('put-folder'),
    ...target,
    ciphertext: envelope,
    parentId: uuid.nullable(),
  }),
  z.strictObject({ op: z.literal('put-tag'), ...target, ciphertext: envelope }),
  z.strictObject({ op: z.literal('trash-item'), ...target }),
  z.strictObject({ op: z.literal('restore-item'), ...target }),
  /** Cannot be undone. An item must be in the trash first; a folder or tag must be unused. */
  z.strictObject({ op: z.literal('purge-item'), ...target }),
  z.strictObject({ op: z.literal('purge-folder'), ...target }),
  z.strictObject({ op: z.literal('purge-tag'), ...target }),
]);
export type VaultChange = z.infer<typeof vaultChangeSchema>;

/** All changes are applied, or none. */
export const vaultChangesRequestSchema = z.strictObject({
  keyVersion: z.int().min(1),
  changes: z.array(vaultChangeSchema).min(1).max(MAX_CHANGES),
});
export const vaultRevisionSchema = z.strictObject({ revision });

const record = {
  id: z.uuid(),
  revision,
  keyVersion: z.int().min(1),
  /** Null after permanent deletion. */
  ciphertext: envelope.nullable(),
  createdAt: timestamp,
};
export const vaultRecordSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('item'),
    ...record,
    folderId: z.uuid().nullable(),
    tagIds: z.array(z.uuid()),
    trashedAt: timestamp.nullable(),
  }),
  z.strictObject({ kind: z.literal('folder'), ...record, parentId: z.uuid().nullable() }),
  z.strictObject({ kind: z.literal('tag'), ...record }),
]);
export type VaultRecord = z.infer<typeof vaultRecordSchema>;

/** Records above the asked revision, oldest change first. */
export const vaultPageSchema = z.strictObject({
  records: z.array(vaultRecordSchema),
  /** Ask again from here. */
  revision,
  more: z.boolean(),
});
export type VaultPage = z.infer<typeof vaultPageSchema>;

export const passwordHistorySchema = z.strictObject({
  entries: z.array(
    z.strictObject({ id: z.uuid(), keyVersion: z.int().min(1), ciphertext: envelope }),
  ),
});
/** Of the whole vault, for a backup. Ask again after the last id while there is more. */
export const allPasswordHistorySchema = z.strictObject({
  entries: z.array(
    z.strictObject({
      id: z.uuid(),
      itemId: z.uuid(),
      keyVersion: z.int().min(1),
      ciphertext: envelope,
    }),
  ),
  more: z.boolean(),
});
export type AllPasswordHistory = z.infer<typeof allPasswordHistorySchema>;
export type PasswordHistory = z.infer<typeof passwordHistorySchema>;
