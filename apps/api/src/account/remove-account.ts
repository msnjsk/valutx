import { audit } from '../auth/audit.js';
import { notify } from '../auth/notify.js';
import type { FileStore } from '../files/file-store.js';
import type { PrismaClient } from '../generated/prisma/client.js';

/**
 * Removes the account, its vault, shares and files for good. The caller has checked that this is wanted.
 * Returns the addresses of those who lose an emergency contact.
 */
export async function removeAccount(
  prisma: Pick<PrismaClient, '$transaction'>,
  store: FileStore,
  userId: string,
  ip: string,
): Promise<string[]> {
  const { files, owners } = await prisma.$transaction(
    async (db) => {
      // Locks the vault: an upload that starts now waits, and then finds nothing.
      const vault = await db.vault.update({
        where: { ownerId: userId },
        data: { revision: { increment: 0 } },
        select: { attachments: { select: { storageKey: true } } },
      });
      const links = await db.recoveryConfiguration.findMany({
        where: {
          method: 'EMERGENCY_CONTACT',
          OR: [{ userId }, { contactUserId: userId }],
        },
        select: { userId: true, contactUserId: true, user: { select: { email: true } } },
      });
      for (const link of links) {
        const other = link.userId === userId ? link.contactUserId : link.userId;
        if (other) await notify(db, other, 'emergency.unnamed');
      }
      await audit(db, 'account.deleted', { userId, ip });
      const { email } = await db.user.delete({ where: { id: userId } });
      await db.emailVerification.deleteMany({ where: { email } });
      return {
        files: vault.attachments.map(({ storageKey }) => storageKey),
        owners: links.filter((link) => link.userId !== userId).map(({ user }) => user.email),
      };
    },
    { timeout: 60_000, maxWait: 10_000 },
  );
  await store.remove(files);
  return owners;
}
