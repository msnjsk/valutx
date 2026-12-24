/** Contract of /admin. About the server and its accounts. Nothing here comes out of a vault. */
import { z } from 'zod';
import { timestamp } from './bytes.js';

const status = z.enum(['up', 'down']);
const count = z.int().min(0);
/** Null: could not be read. */
const bytes = count.nullable();

export const adminOverviewSchema = z.strictObject({
  server: z.strictObject({
    version: z.string(),
    node: z.string(),
    startedAt: timestamp,
    time: timestamp,
  }),
  database: z.strictObject({ status, bytes }),
  redis: z.strictObject({ status }),
  files: z.strictObject({ count, bytes: count, diskFreeBytes: bytes, diskTotalBytes: bytes }),
  accounts: z.strictObject({ total: count, withTwoFactor: count, openSessions: count }),
  settings: z.strictObject({
    webOrigin: z.string(),
    registration: z.boolean(),
    mail: z.boolean(),
    breachCheck: z.boolean(),
    vaultStorage: z.enum(['closed', 'test', 'open']),
    requestsPerMinute: count,
    vaultQuotaMb: count,
    fileMaxMb: count,
    fileQuotaMb: count,
  }),
  /** Of the last 24 hours. */
  events: z.array(z.strictObject({ event: z.string(), count })),
  /** Requests that a limit refused in the last 24 hours. Null while Redis is down. */
  refused: z.array(z.strictObject({ limit: z.string(), count })).nullable(),
  /** Written by the backup script. */
  lastBackup: z.strictObject({ at: timestamp, bytes: count }).nullable(),
});
export type AdminOverview = z.infer<typeof adminOverviewSchema>;

export const adminAccountsSchema = z.strictObject({
  accounts: z.array(
    z.strictObject({
      id: z.uuid(),
      email: z.string(),
      status: z.string(),
      isAdmin: z.boolean(),
      twoFactor: z.boolean(),
      createdAt: timestamp,
      lastActiveAt: timestamp.nullable(),
      items: count,
      fileBytes: count,
    }),
  ),
  /** Ask again after this id. Null: there are no more. */
  next: z.uuid().nullable(),
});
export type AdminAccounts = z.infer<typeof adminAccountsSchema>;

export const adminEventsSchema = z.strictObject({
  events: z.array(
    z.strictObject({
      id: z.uuid(),
      event: z.string(),
      createdAt: timestamp,
      ipAddress: z.string().nullable(),
      /** Null after the account was deleted. */
      email: z.string().nullable(),
    }),
  ),
});
export type AdminEvents = z.infer<typeof adminEventsSchema>;

/** Row of ServerConfiguration. */
export const lastBackupSchema = z.object({ at: z.iso.datetime(), bytes: count });
export const LAST_BACKUP = 'backup.last';
