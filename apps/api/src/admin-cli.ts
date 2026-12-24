/* eslint-disable no-console -- a command-line program */
/**
 * Who is an administrator is decided on the server only. No route can change it, so a stolen
 * session cannot make itself one. Deleting an account is for owners who forgot the master password; it
 * gives nobody access to the vault. Usage: node dist/admin-cli.js <command>
 */
import { removeAccount } from './account/remove-account.js';
import { listAdmins, setAdmin } from './admin/roles.js';
import { parseEnv } from './config/env.js';
import { FileStore } from './files/file-store.js';
import { PrismaService } from './infrastructure/prisma.service.js';

const [command, email, ...rest] = process.argv.slice(2);
const isList = command === 'list' && !email;
const isDeletion = command === 'delete-account' && email && rest.join() === '--yes';
const isChange = (command === 'grant' || command === 'revoke') && email && rest.length === 0;

if (!isList && !isChange && !isDeletion) {
  console.error('usage: admin-cli list | grant <email> | revoke <email>');
  console.error(
    '       admin-cli delete-account <email> --yes   (vault and files are lost for good)',
  );
  process.exitCode = 2;
} else if (isDeletion) {
  const env = parseEnv(process.env);
  const db = new PrismaService(env);
  try {
    const user = await db.user.findUnique({ where: { email: email.trim().toLowerCase() } });
    if (user) await removeAccount(db, new FileStore(env), user.id, '');
    else process.exitCode = 1;
    console.log(user ? 'The account was deleted.' : 'There is no such account.');
  } finally {
    await db.$disconnect();
  }
} else {
  const db = new PrismaService(parseEnv(process.env));
  try {
    if (isChange && !(await setAdmin(db, email, command === 'grant'))) {
      console.error('Nothing changed: no active account with this address, or it is so already.');
      process.exitCode = 1;
    }
    const admins = await listAdmins(db);
    console.log(admins.length === 0 ? 'There are no administrators.' : 'Administrators:');
    for (const { email: address, twoFactor } of admins) {
      const note = twoFactor?.enabledAt ? '' : ' (no access until two-factor authentication is on)';
      console.log(`- ${address}${note}`);
    }
  } finally {
    await db.$disconnect();
  }
}
