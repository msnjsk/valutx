/** Contract of /auth and /account. Byte strings are base64url without padding. */
import { z } from 'zod';
import { bytes, proof, secondFactorCode, timestamp, token, uuid, wrappedKey } from './bytes.js';
import { emailSchema } from './email.js';

/** From the server, so the values are not trusted: packages/crypto refuses unknown profiles. */
const kdfSchema = z.strictObject({
  algorithm: z.literal('argon2id'),
  memoryKiB: z.int(),
  iterations: z.int(),
  parallelism: z.int(),
});

export const kdfParametersSchema = z.strictObject({ kdf: kdfSchema, kdfSalt: bytes(16) });
export type KdfParameters = z.infer<typeof kdfParametersSchema>;

/** Everything that depends on the master password. Always replaced together. */
export const credentialsSchema = z.strictObject({
  kdf: kdfSchema,
  kdfSalt: bytes(16),
  authenticationKey: bytes(32),
  wrappedVaultKey: wrappedKey,
});
export type Credentials = z.infer<typeof credentialsSchema>;

export const emailRequestSchema = z.strictObject({ email: emailSchema });
export const registrationTokenSchema = z.strictObject({ token });
export const registrationEmailSchema = z.strictObject({ email: z.string() });
export const registerRequestSchema = z.strictObject({
  token,
  /** Created by the client, because the wrapped vault key is bound to both. */
  userId: uuid,
  vaultId: uuid,
  credentials: credentialsSchema,
});
export const loginRequestSchema = z.strictObject({
  email: emailSchema,
  ...proof,
  trustDevice: z.boolean().default(false),
});
/** The extension has no cookies. It sends and gets the same two tokens in the body instead. */
export const extensionLoginRequestSchema = loginRequestSchema.extend({
  deviceToken: token.exactOptional(),
});
export const proofRequestSchema = z.strictObject(proof);
export const changePasswordRequestSchema = z.strictObject({
  ...proof,
  credentials: credentialsSchema,
});
export const enableTwoFactorRequestSchema = z.strictObject({ code: z.string().regex(/^\d{6}$/) });
export const renameDeviceRequestSchema = z.strictObject({
  name: z.string().trim().min(1).max(100),
});
export const AUTO_LOCK_SECONDS = [60, 300, 900, 1800, 3600] as const;
export const TRASH_RETENTION_DAYS = [7, 30, 90, 365] as const;
export const PASSWORD_HISTORY_LIMITS = [0, 5, 20, 50] as const;
export const CLIPBOARD_CLEAR_SECONDS = [15, 30, 60, 120] as const;
export const settingsRequestSchema = z.strictObject({
  autoLockSeconds: z.literal([...AUTO_LOCK_SECONDS]).exactOptional(),
  trashRetentionDays: z.literal([...TRASH_RETENTION_DAYS]).exactOptional(),
  passwordHistoryLimit: z.literal([...PASSWORD_HISTORY_LIMITS]).exactOptional(),
  clipboardClearSeconds: z.literal([...CLIPBOARD_CLEAR_SECONDS]).exactOptional(),
  breachCheckEnabled: z.boolean().exactOptional(),
  shareMailEnabled: z.boolean().exactOptional(),
});
export type Settings = z.infer<typeof settingsRequestSchema>;
export const recoveryKeyRequestSchema = z.strictObject({
  ...proof,
  recoveryAuthenticationKey: bytes(32),
  wrappedVaultKey: wrappedKey,
});
export const startRecoveryRequestSchema = z.strictObject({
  email: emailSchema,
  recoveryAuthenticationKey: bytes(32),
  code: secondFactorCode.optional(),
});
export const finishRecoveryRequestSchema = z.strictObject({
  ticket: token,
  credentials: credentialsSchema,
});

const vaultSchema = z.strictObject({
  id: z.uuid(),
  keyVersion: z.int().min(1),
  wrappedVaultKey: wrappedKey,
});

/** What a signed-in client needs to unlock. Contains nothing that opens the vault by itself. */
export const sessionSchema = z.strictObject({
  sessionId: z.uuid(),
  deviceId: z.uuid(),
  user: z.strictObject({ id: z.uuid(), email: z.string() }),
  kdf: kdfSchema,
  kdfSalt: bytes(16),
  vault: vaultSchema,
  twoFactorEnabled: z.boolean(),
  /** May see the administration page. Gives no access to any vault. */
  isAdmin: z.boolean(),
  recoveryKeyCreatedAt: timestamp.nullable(),
  autoLockSeconds: z.int(),
  trashRetentionDays: z.int(),
  passwordHistoryLimit: z.int(),
  clipboardClearSeconds: z.int(),
  /** The user's consent. */
  breachCheckEnabled: z.boolean(),
  /** A mail when a share is opened for the first time. Mails about security are always sent. */
  shareMailEnabled: z.boolean(),
  /** Whether this server offers the check at all. */
  breachCheckAvailable: z.boolean(),
  /** `closed`: nothing can be saved. `test`: development, for test data only. */
  vaultStorage: z.enum(['closed', 'test', 'open']),
});
export type Session = z.infer<typeof sessionSchema>;
export const extensionLoginSchema = z.strictObject({
  session: sessionSchema,
  sessionToken: token,
  /** Only for a new device. */
  deviceToken: token.exactOptional(),
});
export type ExtensionLogin = z.infer<typeof extensionLoginSchema>;

export const twoFactorSetupSchema = z.strictObject({ secret: z.string(), uri: z.string() });
export type TwoFactorSetup = z.infer<typeof twoFactorSetupSchema>;
export const recoveryCodesSchema = z.strictObject({ codes: z.array(z.string()) });

export const recoveryTicketSchema = z.strictObject({
  ticket: token,
  userId: z.uuid(),
  vault: vaultSchema,
});
export type RecoveryTicket = z.infer<typeof recoveryTicketSchema>;

export const devicesSchema = z.strictObject({
  devices: z.array(
    z.strictObject({
      id: z.uuid(),
      name: z.string(),
      type: z.enum(['WEB', 'BROWSER_EXTENSION', 'MOBILE']),
      browser: z.string().nullable(),
      os: z.string().nullable(),
      trustedUntil: timestamp.nullable(),
      lastActiveAt: timestamp,
      /** When it last had the complete vault. */
      lastSyncedAt: timestamp.nullable(),
      createdAt: timestamp,
      sessions: z.array(
        z.strictObject({ id: z.uuid(), createdAt: timestamp, lastUsedAt: timestamp }),
      ),
    }),
  ),
});
export type Device = z.infer<typeof devicesSchema>['devices'][number];

export const ACCOUNT_EVENTS = [
  'account.created',
  'login.succeeded',
  'login.failed',
  'login.code_failed',
  'session.ended',
  'session.others_ended',
  'device.added',
  'device.renamed',
  'device.revoked',
  'password.changed',
  'two_factor.enabled',
  'two_factor.disabled',
  'two_factor.codes_replaced',
  'two_factor.code_used',
  'recovery_key.created',
  'recovery_key.removed',
  'recovery_key.used',
  'share.created',
  'share.revoked',
  'share.opened',
  'emergency.key_created',
  'emergency.key_removed',
  'emergency.contact_added',
  'emergency.contact_removed',
  'emergency.requested',
  'emergency.allowed',
  'emergency.refused',
  'emergency.released',
  'emergency.opened',
  'admin.granted',
  'admin.revoked',
  'admin.accounts_viewed',
  'admin.events_viewed',
  'account.deleted',
] as const;
export type AccountEvent = (typeof ACCOUNT_EVENTS)[number];
export const activitySchema = z.strictObject({
  events: z.array(
    z.strictObject({
      id: z.uuid(),
      event: z.string(),
      createdAt: timestamp,
      ipAddress: z.string().nullable(),
    }),
  ),
});
export type Activity = z.infer<typeof activitySchema>;

/** Codes that a client reacts to. All other errors carry the text of the HTTP status. */
export const AUTH_ERROR_CODES = [
  'invalid_credentials',
  'second_factor_required',
  'invalid_code',
  'link_invalid',
  'account_exists',
  'registration_unavailable',
  'recovery_expired',
  'not_signed_in',
  'too_many_attempts',
  'outdated',
  'vault_closed',
  'vault_full',
  'breach_check_unavailable',
  'storage_full',
  'file_too_large',
  'share_unavailable',
  'share_password_wrong',
  'contact_unavailable',
] as const;
export type AuthErrorCode = (typeof AUTH_ERROR_CODES)[number];
