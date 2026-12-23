import { type AccountEvent, NOTIFICATION_TYPES, type NotificationType } from '@vaultx/validation';
import type { Prisma } from '../generated/prisma/client.js';
import { notify } from './notify.js';

/** Shown in the app as well. Events of emergency access and shares tell the right person themselves. */
const isShown = (event: AccountEvent): event is AccountEvent & NotificationType =>
  (NOTIFICATION_TYPES as readonly string[]).includes(event) &&
  !event.startsWith('emergency.') &&
  !event.startsWith('share.');

/** Names and ids only: no tokens, no emails, no text that a user entered. */
export async function audit(
  db: Prisma.TransactionClient,
  event: AccountEvent,
  entry: { userId: string; ip: string; deviceId?: string | undefined },
): Promise<void> {
  await db.auditLog.create({
    data: {
      event,
      userId: entry.userId,
      deviceId: entry.deviceId ?? null,
      ipAddress: entry.ip || null,
    },
  });
  if (isShown(event)) await notify(db, entry.userId, event);
}
