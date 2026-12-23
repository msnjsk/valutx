/** Contract of /emergency. docs/security/SHARING_FILES_BACKUP.md, section 4. */
import { z } from 'zod';
import { emailSchema } from './email.js';
import { bytes, envelopeOf, proof, timestamp, uuid, wrappedKey } from './bytes.js';

export const WAITING_DAYS = [1, 3, 7, 14, 30] as const;
export const MAX_EMERGENCY_CONTACTS = 5;

const publicKey = bytes(32);
const keyVersion = z.int().min(1);
/** Format byte, encapsulated key, 32-byte key and tag. */
const contactEnvelope = bytes(81);

export const contactKeyRequestSchema = z.strictObject({
  ...proof,
  publicKey,
  sealedPrivateKey: wrappedKey,
  keyVersion,
});
export const findContactRequestSchema = z.strictObject({ email: emailSchema });
export const foundContactSchema = z.strictObject({ userId: z.uuid(), publicKey });
export type FoundContact = z.infer<typeof foundContactSchema>;
export const addContactRequestSchema = z.strictObject({
  ...proof,
  id: uuid,
  contactUserId: uuid,
  /** The key that the user has compared. Refused if the contact has another one by now. */
  publicKey,
  wrappedVaultKey: contactEnvelope,
  contact: envelopeOf(2048),
  keyVersion,
  waitingDays: z.literal([...WAITING_DAYS]),
});
/** Letting somebody in needs the password again. Refusing does not. */
export const answerRequestSchema = z.discriminatedUnion('allow', [
  z.strictObject({ allow: z.literal(true), ...proof }),
  z.strictObject({ allow: z.literal(false) }),
]);

const request = z
  .strictObject({
    status: z.enum(['waiting', 'released', 'refused']),
    requestedAt: timestamp,
    availableAt: timestamp,
  })
  .nullable();
export type EmergencyRequest = z.infer<typeof request>;

export const emergencySchema = z.strictObject({
  /** Set when this user agreed to be a contact. */
  ownKey: z.strictObject({ publicKey, sealedPrivateKey: wrappedKey }).nullable(),
  /** People who can ask for this user's vault. */
  contacts: z.array(
    z.strictObject({
      id: z.uuid(),
      /** Encrypted with the vault key: who it is, and the key that was compared. */
      contact: z.string(),
      keyVersion,
      waitingDays: z.int(),
      createdAt: timestamp,
      request,
    }),
  ),
  /** People who named this user. */
  owners: z.array(
    z.strictObject({
      id: z.uuid(),
      email: z.string(),
      waitingDays: z.int(),
      createdAt: timestamp,
      request,
    }),
  ),
});
export type Emergency = z.infer<typeof emergencySchema>;

export const releasedVaultSchema = z.strictObject({
  ownerId: z.uuid(),
  vaultId: z.uuid(),
  keyVersion,
  wrappedVaultKey: contactEnvelope,
});
export type ReleasedVault = z.infer<typeof releasedVaultSchema>;
