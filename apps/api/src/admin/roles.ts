import { audit } from '../auth/audit.js';
import type { PrismaClient } from '../generated/prisma/client.js';

type Db = Pick<PrismaClient, 'user' | '$transaction'>;

/** False: there is no such active account, or it has the role already. */
export function setAdmin(db: Db, email: string, isAdmin: boolean): Promise<boolean> {
  return db.$transaction(async (tx) => {
    const user = await tx.user.findUnique({ where: { email: email.trim().toLowerCase() } });
    const role = isAdmin ? 'ADMIN' : 'USER';
    if (user?.status !== 'ACTIVE' || user.role === role) return false;
    await tx.user.update({ where: { id: user.id }, data: { role } });
    // The owner of the account sees this in the app.
    await audit(tx, isAdmin ? 'admin.granted' : 'admin.revoked', { userId: user.id, ip: '' });
    return true;
  });
}

export const listAdmins = (db: Db) =>
  db.user.findMany({
    where: { role: 'ADMIN' },
    orderBy: { email: 'asc' },
    select: { email: true, twoFactor: { select: { enabledAt: true } } },
  });
