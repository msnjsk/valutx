import { randomBytes, randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PrismaClient } from '../src/generated/prisma/client.js';

// Connects as the restricted application role against an already migrated database, and removes
// only the users it creates.
process.loadEnvFile(new URL('../../../.env', import.meta.url));
const connectionString = process.env['DATABASE_URL'];
if (!connectionString) throw new Error('DATABASE_URL is required for integration tests');
const db = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

const createdUsers: string[] = [];
// Random bytes stand in for envelopes; the server must not care what they contain.
const blob = () => randomBytes(48);

async function createVault() {
  const user = await db.user.create({
    data: { id: randomUUID(), email: `${randomUUID()}@test.invalid` },
  });
  createdUsers.push(user.id);
  return db.vault.create({
    data: { id: randomUUID(), ownerId: user.id, wrappedVaultKey: blob() },
  });
}
const folderIn = (vaultId: string) =>
  db.folder.create({
    data: { id: randomUUID(), vaultId, nameCiphertext: blob(), keyVersion: 1, revision: 1n },
  });
const itemIn = (vaultId: string, folderId?: string) =>
  db.vaultItem.create({
    data: {
      id: randomUUID(),
      vaultId,
      folderId: folderId ?? null,
      ciphertext: blob(),
      keyVersion: 1,
      revision: 2n,
    },
  });

let vault: Awaited<ReturnType<typeof createVault>>;
beforeEach(async () => {
  vault = await createVault();
});
afterEach(async () => {
  await db.user.deleteMany({ where: { id: { in: createdUsers.splice(0) } } });
});
afterAll(() => db.$disconnect());

describe('vault isolation', () => {
  it('cannot file an item under a folder of another vault', async () => {
    const foreign = await folderIn((await createVault()).id);
    await expect(itemIn(vault.id, foreign.id)).rejects.toMatchObject({ code: 'P2003' });
  });

  it('cannot attach a tag of another vault', async () => {
    const other = await createVault();
    const tag = await db.tag.create({
      data: {
        id: randomUUID(),
        vaultId: other.id,
        nameCiphertext: blob(),
        keyVersion: 1,
        revision: 1n,
      },
    });
    const item = await itemIn(vault.id);
    const link = { itemId: item.id, tagId: tag.id, vaultId: vault.id };
    await expect(db.vaultItemTag.create({ data: link })).rejects.toMatchObject({ code: 'P2003' });
  });
});

describe('deletion', () => {
  it('refuses to delete a folder that still holds items', async () => {
    const folder = await folderIn(vault.id);
    const item = await itemIn(vault.id, folder.id);
    await expect(db.folder.delete({ where: { id: folder.id } })).rejects.toMatchObject({
      code: 'P2003',
    });
    expect(await db.vaultItem.count({ where: { id: item.id } })).toBe(1);
  });

  it('removes everything a user owns, nested folders included', async () => {
    const parent = await folderIn(vault.id);
    const child = await folderIn(vault.id);
    await db.folder.update({ where: { id: child.id }, data: { parentId: parent.id } });
    await itemIn(vault.id, child.id);
    await db.user.delete({ where: { id: vault.ownerId } });
    expect(await db.vaultItem.count({ where: { vaultId: vault.id } })).toBe(0);
    expect(await db.folder.count({ where: { vaultId: vault.id } })).toBe(0);
  });
});

describe('check constraints', () => {
  it('rejects an email that is not normalised', async () => {
    await expect(
      db.user.create({ data: { id: randomUUID(), email: 'Ada@Test.invalid' } }),
    ).rejects.toThrow();
  });

  it('allows an item without ciphertext only as a tombstone', async () => {
    const item = await itemIn(vault.id);
    const where = { id: item.id };
    await expect(db.vaultItem.update({ where, data: { ciphertext: null } })).rejects.toThrow();
    // Purging must drop the ciphertext as well.
    await expect(db.vaultItem.update({ where, data: { purgedAt: new Date() } })).rejects.toThrow();
    await db.vaultItem.update({ where, data: { ciphertext: null, purgedAt: new Date() } });
  });

  it('cannot count more share accesses than allowed', async () => {
    const share = await db.share.create({
      data: {
        id: randomUUID(),
        ownerId: vault.ownerId,
        payloadCiphertext: blob(),
        infoCiphertext: blob(),
        keyVersion: 1,
        accessTokenHash: randomBytes(32),
        maxAccesses: 1,
        accessCount: 1,
      },
    });
    await expect(
      db.share.update({ where: { id: share.id }, data: { accessCount: { increment: 1 } } }),
    ).rejects.toThrow();
  });
});

it('gives the application role no schema rights', async () => {
  await expect(db.$executeRawUnsafe('CREATE TABLE intruder (id int)')).rejects.toThrow(
    /permission denied/,
  );
  await expect(db.$executeRawUnsafe('DROP TABLE "User" CASCADE')).rejects.toThrow(/must be owner/);
});

describe('accounts', () => {
  const credential = (memory: number, saltBytes = 16) => ({
    userId: vault.ownerId,
    authVerifier: 'x',
    kdfSalt: randomBytes(saltBytes),
    kdfMemoryKiB: memory,
    kdfIterations: 3,
    kdfParallelism: 1,
  });

  it('stores only the accepted key derivation profiles', async () => {
    await expect(db.userCredential.create({ data: credential(19_456) })).rejects.toThrow();
    await expect(db.userCredential.create({ data: credential(65_536, 32) })).rejects.toThrow();
    await db.userCredential.create({ data: credential(65_536) });
  });

  it('keeps one vault and one active recovery key for each account', async () => {
    const second = { id: randomUUID(), ownerId: vault.ownerId, wrappedVaultKey: blob() };
    await expect(db.vault.create({ data: second })).rejects.toMatchObject({ code: 'P2002' });
    const recovery = {
      userId: vault.ownerId,
      method: 'RECOVERY_KEY' as const,
      wrappedVaultKey: blob(),
      keyVersion: 1,
      verifier: randomBytes(32),
    };
    const unverifiable = { ...recovery, verifier: null };
    await expect(db.recoveryConfiguration.create({ data: unverifiable })).rejects.toThrow();
    await db.recoveryConfiguration.create({ data: recovery });
    await expect(db.recoveryConfiguration.create({ data: recovery })).rejects.toThrow();
  });
});
