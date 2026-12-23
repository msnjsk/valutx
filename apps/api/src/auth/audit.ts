import type { AccountEvent } from '@vaultx/validation';
import type { Prisma } from '../generated/prisma/client.js';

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
}
