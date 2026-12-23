/**
 * What is inside the ciphertext of attachments, shares, contacts and backups. Clients only: the API must
 * never use this. docs/security/SHARING_FILES_BACKUP.md.
 */
import { z } from 'zod';
import {
  CONTENT_VERSION,
  folderContentSchema,
  itemContentSchema,
  MAX_FIELD_LENGTH,
  tagContentSchema,
} from './item-content.js';

const schemaVersion = z.literal(CONTENT_VERSION);
const id = z.uuid();
const time = z.iso.datetime();
const fileName = z.string().min(1).max(255);

export const attachmentContentSchema = z.strictObject({
  schemaVersion,
  /** Decides, not the copy that the server keeps (D9). */
  itemId: id,
  name: fileName,
  /** Before encryption. */
  size: z.int().min(0),
});
export type AttachmentContent = z.infer<typeof attachmentContentSchema>;

/** Without folder, tags and times: they are the owner's business. */
const sharedItemSchema = z.strictObject({
  type: itemContentSchema.shape.type,
  title: itemContentSchema.shape.title,
  values: itemContentSchema.shape.values,
  notes: itemContentSchema.shape.notes,
  customFields: itemContentSchema.shape.customFields,
});
export type SharedItem = z.infer<typeof sharedItemSchema>;
export const MAX_SHARED_ITEMS = 20;
export const shareContentSchema = z.strictObject({
  schemaVersion,
  items: z.array(sharedItemSchema).min(1).max(MAX_SHARED_ITEMS),
});
export type ShareContent = z.infer<typeof shareContentSchema>;
/** For the owner's list. */
export const shareInfoContentSchema = z.strictObject({
  schemaVersion,
  titles: z.array(z.string()).max(MAX_SHARED_ITEMS),
});

export const contactContentSchema = z.strictObject({
  schemaVersion,
  userId: id,
  email: z.string(),
  /** The key that the user compared, base64url. */
  publicKey: z.string(),
});
export type ContactContent = z.infer<typeof contactContentSchema>;

export const backupContentSchema = z.strictObject({
  schemaVersion,
  createdAt: time,
  folders: z.array(z.strictObject({ id, content: folderContentSchema })),
  tags: z.array(z.strictObject({ id, content: tagContentSchema })),
  items: z.array(
    z.strictObject({
      id,
      trashed: z.boolean(),
      content: itemContentSchema,
      history: z.array(
        z.strictObject({ password: z.string().max(MAX_FIELD_LENGTH), replacedAt: time }),
      ),
    }),
  ),
  /** Their contents follow in this order. */
  files: z.array(z.strictObject({ itemId: id, name: fileName, size: z.int().min(0) })),
});
export type BackupContent = z.infer<typeof backupContentSchema>;
