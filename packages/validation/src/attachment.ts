/** Contract of /vault/attachments. Contents are bytes of docs/security/SHARING_FILES_BACKUP.md, 2. */
import { z } from 'zod';
import { envelopeOf, timestamp, uuid, wrappedKey } from './bytes.js';

/** One request carries one segment of the encrypted file. The last one can be shorter. */
export const UPLOAD_SEGMENT_BYTES = 1024 * 1024;
/** Per item. The size of files is limited by the server's settings. */
export const MAX_ATTACHMENTS_PER_ITEM = 20;

const attachment = {
  id: uuid,
  itemId: uuid,
  keyVersion: z.int().min(1),
  metadata: envelopeOf(2048),
  wrappedFileKey: wrappedKey,
  /** Of the encrypted file. */
  size: z.int().min(56),
};
export const createAttachmentRequestSchema = z.strictObject(attachment);
export type CreateAttachment = z.infer<typeof createAttachmentRequestSchema>;

export const attachmentsSchema = z.strictObject({
  /** Only complete ones. */
  attachments: z.array(z.strictObject({ ...attachment, createdAt: timestamp })),
  /** Encrypted bytes of this account, unfinished uploads included. */
  usedBytes: z.int().min(0),
  quotaBytes: z.int().min(0),
  maxFileBytes: z.int().min(0),
});
export type Attachments = z.infer<typeof attachmentsSchema>;
export type AttachmentRecord = Attachments['attachments'][number];
