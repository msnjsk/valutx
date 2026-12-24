/** Contract of /shares. docs/security/SHARING_FILES_BACKUP.md, section 1. */
import { z } from 'zod';
import { bytes, envelopeOf, timestamp, token, uuid } from './bytes.js';

export const MAX_SHARE_BYTES = 200 * 1024;
export const MAX_ACTIVE_SHARES = 200;
/** With the ended ones, which stay in the list for 30 days. */
export const MAX_SHARES = 1000;
/** Hours. Null: until it is revoked. */
export const SHARE_HOURS = [1, 24, 168, 720] as const;

export const createShareRequestSchema = z.strictObject({
  id: uuid,
  accessToken: token,
  payload: envelopeOf(MAX_SHARE_BYTES),
  /** What the owner sees in the list. Encrypted with the vault key. */
  info: envelopeOf(8192),
  keyVersion: z.int().min(1),
  oneTime: z.boolean(),
  hours: z.literal([...SHARE_HOURS]).nullable(),
  password: z.strictObject({ salt: bytes(16), authenticationKey: bytes(32) }).nullable(),
});
export type CreateShare = z.infer<typeof createShareRequestSchema>;

export const sharesSchema = z.strictObject({
  shares: z.array(
    z.strictObject({
      id: z.uuid(),
      info: z.string(),
      keyVersion: z.int(),
      createdAt: timestamp,
      expiresAt: timestamp.nullable(),
      oneTime: z.boolean(),
      hasPassword: z.boolean(),
      status: z.enum(['active', 'used', 'expired', 'revoked']),
      /** Newest first, up to 20. */
      accesses: z.array(
        z.strictObject({
          at: timestamp,
          granted: z.boolean(),
          network: z.string().nullable(),
        }),
      ),
    }),
  ),
});
export type OwnShare = z.infer<typeof sharesSchema>['shares'][number];

export const lookAtShareRequestSchema = z.strictObject({ accessToken: token });
export const shareStateSchema = z.strictObject({
  /** Null: no password. The profile is always `standard`. */
  passwordSalt: bytes(16).nullable(),
  oneTime: z.boolean(),
  expiresAt: timestamp.nullable(),
});
export type ShareState = z.infer<typeof shareStateSchema>;
export const openShareRequestSchema = z.strictObject({
  accessToken: token,
  passwordAuthenticationKey: bytes(32).nullable(),
});
export const sharePayloadSchema = z.strictObject({ payload: envelopeOf(MAX_SHARE_BYTES) });
