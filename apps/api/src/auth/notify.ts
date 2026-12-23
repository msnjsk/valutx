import type { NotificationType } from '@vaultx/validation';
import type { Prisma } from '../generated/prisma/client.js';

/** For the list in the app. The type and nothing else: no names, no emails, no content. */
export async function notify(
  db: Prisma.TransactionClient,
  userId: string,
  type: NotificationType,
): Promise<void> {
  await db.notification.create({ data: { userId, type } });
}
