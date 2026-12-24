import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import {
  MAX_FOLDER_DEPTH,
  MAX_VAULT_ROWS,
  type AllPasswordHistory,
  type PasswordHistory,
  VAULT_LIMITS,
  type VaultChange,
  type vaultChangesRequestSchema,
  type VaultPage,
  type VaultRecord,
} from '@vaultx/validation';
import type { z } from 'zod';
import type { AuthContext } from '../auth/client.js';
import { isUniqueViolation } from '../auth/credentials.js';
import { ApiException } from '../common/api.exception.js';
import { fromBase64Url, toBase64Url } from '../common/zod.js';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.js';
import { FileStore } from '../files/file-store.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../infrastructure/prisma.service.js';
import { vaultStorage } from './storage.js';

type Db = Prisma.TransactionClient;
type Of<Op extends VaultChange['op']> = Extract<VaultChange, { op: Op }>;

const PAGE_SIZE = 200;
const HISTORY_PAGE = 500;
const MIB = 1024 * 1024;
const DAY_MS = 24 * 60 * 60 * 1000;
const PURGE_BATCH = 500;

const isForeignKeyViolation = (error: unknown) =>
  (error as { code?: unknown } | null)?.code === 'P2003';
const text = (bytes: Uint8Array | null) => (bytes ? toBase64Url(bytes) : null);

/**
 * Stores envelopes and their order. Every query contains the vault of the session's user, so an id
 * of another vault behaves like one that does not exist.
 */
@Injectable()
export class VaultService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ENV) private readonly env: Env,
    @Inject(FileStore) private readonly files: FileStore,
  ) {}

  /** Without any check of who is asking: the caller has done that. */
  async read(ownerId: string, since: number): Promise<{ vaultId: string; page: VaultPage }> {
    const { vaultId, ...result } = await this.prisma.$transaction(
      async (db) => {
        const vault = await db.vault.findUniqueOrThrow({ where: { ownerId } });
        const query = {
          where: { vaultId: vault.id, revision: { gt: BigInt(since) } },
          orderBy: { revision: 'asc' },
          take: PAGE_SIZE + 1,
        } as const;
        const items = await db.vaultItem.findMany({
          ...query,
          include: { tags: { select: { tagId: true } } },
        });
        const folders = await db.folder.findMany(query);
        const tags = await db.tag.findMany(query);
        const records: VaultRecord[] = [
          ...items.map((row) => ({
            kind: 'item' as const,
            ...common(row, row.ciphertext),
            folderId: row.folderId,
            tagIds: row.tags.map(({ tagId }) => tagId),
            trashedAt: row.deletedAt?.toISOString() ?? null,
          })),
          ...folders.map((row) => ({
            kind: 'folder' as const,
            ...common(row, row.nameCiphertext),
            parentId: row.parentId,
          })),
          ...tags.map((row) => ({ kind: 'tag' as const, ...common(row, row.nameCiphertext) })),
        ].sort((a, b) => a.revision - b.revision);
        const page = records.slice(0, PAGE_SIZE);
        const more = records.length > PAGE_SIZE;
        const last = page.at(-1)?.revision ?? since;
        const revision = more ? last : Number(vault.revision);
        return { vaultId: vault.id, records: page, revision, more };
      },
      // One moment for all three tables.
      { isolationLevel: 'RepeatableRead' },
    );
    return { vaultId, page: result };
  }

  async changesSince(auth: AuthContext, since: number): Promise<VaultPage> {
    const { vaultId, page: result } = await this.read(auth.userId, since);
    if (!result.more) {
      // Shown in the list of devices. Nothing depends on it.
      const { deviceId } = auth;
      const state = { lastPulledRevision: BigInt(result.revision), lastSyncedAt: new Date() };
      await this.prisma.syncState.upsert({
        where: { deviceId_vaultId: { deviceId, vaultId } },
        create: { deviceId, vaultId, ...state },
        update: state,
      });
    }
    return result;
  }

  /** All changes or none. Each one gets its own revision, in the given order. */
  async change(
    auth: AuthContext,
    { keyVersion, changes }: z.infer<typeof vaultChangesRequestSchema>,
  ): Promise<{ revision: number }> {
    if (vaultStorage(this.env) === 'closed') throw new ApiException('vault_closed');
    const lostFiles: string[] = [];
    try {
      const result = await this.prisma.$transaction(
        async (db) => {
          // Locks the row, so changes of one vault happen one after the other.
          const vault = await db.vault.update({
            where: { ownerId: auth.userId },
            data: { revision: { increment: changes.length } },
          });
          if (vault.keyVersion !== keyVersion) throw new ApiException('outdated');
          const writer = new Writer(db, vault.id, keyVersion, lostFiles);
          let revision = vault.revision - BigInt(changes.length);
          for (const change of changes) await writer.apply(change, (revision += 1n));
          await writer.check(changes, this.env.VAULT_QUOTA_MB * MIB);
          if (
            changes.some(
              (change) => change.op === 'put-item' && (change.history ?? change.olderHistory),
            )
          ) {
            const { userId } = auth;
            const settings = await db.userSecuritySettings.findUnique({ where: { userId } });
            await trimHistory(db, userId, settings?.passwordHistoryLimit ?? 20);
          }
          return { revision: Number(vault.revision) };
        },
        { timeout: 20_000, maxWait: 10_000 },
      );
      // Only now: a transaction that fails must not have deleted anything.
      await this.files.remove(lostFiles);
      return result;
    } catch (error) {
      // An id that exists, here or in another vault. The two look the same to the client.
      if (isUniqueViolation(error)) throw new ApiException('outdated');
      if (isForeignKeyViolation(error)) throw new BadRequestException();
      throw error;
    }
  }

  async history(auth: AuthContext, itemId: string): Promise<PasswordHistory> {
    const rows = await this.prisma.passwordHistory.findMany({
      where: { itemId, item: { vault: { ownerId: auth.userId } } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    return {
      entries: rows.map(({ id, keyVersion, ciphertext }) => ({
        id,
        keyVersion,
        ciphertext: toBase64Url(ciphertext),
      })),
    };
  }

  async allHistory(auth: AuthContext, after?: string): Promise<AllPasswordHistory> {
    const rows = await this.prisma.passwordHistory.findMany({
      where: { item: { vault: { ownerId: auth.userId } }, ...(after ? { id: { gt: after } } : {}) },
      orderBy: { id: 'asc' },
      take: HISTORY_PAGE + 1,
    });
    return {
      entries: rows.slice(0, HISTORY_PAGE).map(({ id, itemId, keyVersion, ciphertext }) => ({
        id,
        itemId,
        keyVersion,
        ciphertext: toBase64Url(ciphertext),
      })),
      more: rows.length > HISTORY_PAGE,
    };
  }

  /** One entry, or all entries of the item. */
  async forgetHistory(auth: AuthContext, itemId: string, id?: string): Promise<void> {
    const { count } = await this.prisma.passwordHistory.deleteMany({
      where: { itemId, item: { vault: { ownerId: auth.userId } }, ...(id ? { id } : {}) },
    });
    if (id && count === 0) throw new NotFoundException();
  }

  /** Items that were in the trash for longer than their owner chose. Run by the cleanup. */
  async purgeExpired(now = Date.now()): Promise<void> {
    const candidates = await this.prisma.vaultItem.findMany({
      // No choice is shorter than a week.
      where: { purgedAt: null, deletedAt: { lt: new Date(now - 7 * DAY_MS) } },
      distinct: ['vaultId'],
      select: {
        vaultId: true,
        vault: {
          select: {
            owner: { select: { securitySettings: { select: { trashRetentionDays: true } } } },
          },
        },
      },
    });
    for (const { vaultId, vault } of candidates) {
      const days = vault.owner.securitySettings?.trashRetentionDays ?? 30;
      const deletedAt = { lt: new Date(now - days * DAY_MS) };
      const lostFiles: string[] = [];
      await this.prisma.$transaction(
        async (db) => {
          // The lock first: a restore at the same moment must win or lose completely.
          const { keyVersion } = await db.vault.update({
            where: { id: vaultId },
            data: { revision: { increment: 0 } },
          });
          const items = await db.vaultItem.findMany({
            where: { vaultId, purgedAt: null, deletedAt },
            take: PURGE_BATCH,
            select: { id: true, revision: true },
          });
          if (items.length === 0) return;
          const { revision: last } = await db.vault.update({
            where: { id: vaultId },
            data: { revision: { increment: items.length } },
          });
          const writer = new Writer(db, vaultId, keyVersion, lostFiles);
          let revision = last - BigInt(items.length);
          for (const item of items) {
            const expectedRevision = Number(item.revision);
            await writer.apply(
              { op: 'purge-item', id: item.id, expectedRevision },
              (revision += 1n),
            );
          }
        },
        { timeout: 60_000 },
      );
      await this.files.remove(lostFiles);
    }
  }
}

/** Keeps the newest entries of each item. */
export async function trimHistory(db: Pick<Db, '$executeRaw'>, userId: string, keep: number) {
  await db.$executeRaw`
    DELETE FROM "PasswordHistory" WHERE "id" IN (
      SELECT "id" FROM (
        SELECT h."id", row_number() OVER (
          PARTITION BY h."itemId" ORDER BY h."createdAt" DESC, h."id" DESC
        ) AS position
        FROM "PasswordHistory" h
        JOIN "VaultItem" i ON i."id" = h."itemId"
        JOIN "Vault" v ON v."id" = i."vaultId"
        WHERE v."ownerId" = ${userId}::uuid
      ) ranked WHERE position > ${keep}
    )`;
}

function common(
  row: { id: string; revision: bigint; keyVersion: number; createdAt: Date },
  ciphertext: Uint8Array | null,
) {
  const { id, revision, keyVersion, createdAt } = row;
  return {
    id,
    revision: Number(revision),
    keyVersion,
    ciphertext: text(ciphertext),
    createdAt: createdAt.toISOString(),
  };
}

/** Applies changes to one vault inside one transaction. */
class Writer {
  constructor(
    private readonly db: Db,
    private readonly vaultId: string,
    private readonly keyVersion: number,
    /** Storage keys of files that belong to deleted items. For the caller, after the transaction. */
    private readonly lostFiles: string[],
  ) {}

  apply(change: VaultChange, revision: bigint): Promise<void> {
    switch (change.op) {
      case 'put-item':
        return this.putItem(change, revision);
      case 'put-folder':
      case 'put-tag':
        return this.putNamed(change, revision);
      case 'trash-item':
        return this.updateItem(change, { deletedAt: null }, { deletedAt: new Date(), revision });
      case 'restore-item':
        return this.updateItem(change, { deletedAt: { not: null } }, { deletedAt: null, revision });
      case 'purge-item':
        return this.purgeItem(change, revision);
      case 'purge-folder':
      case 'purge-tag':
        return this.purgeNamed(change, revision);
    }
  }

  /** The row as the client knows it. Anything else is a conflict and changes nothing. */
  private expected({ id, expectedRevision }: VaultChange) {
    return { id, vaultId: this.vaultId, revision: BigInt(expectedRevision), purgedAt: null };
  }

  private async updateItem(
    change: VaultChange,
    where: Prisma.VaultItemWhereInput,
    data: Prisma.VaultItemUncheckedUpdateManyInput,
  ): Promise<void> {
    const { count } = await this.db.vaultItem.updateMany({
      where: { ...this.expected(change), ...where },
      data,
    });
    if (count !== 1) throw new ApiException('outdated');
  }

  private async putItem(change: Of<'put-item'>, revision: bigint): Promise<void> {
    const { db, vaultId, keyVersion } = this;
    const { id, folderId, tagIds, history } = change;
    const data = { ciphertext: fromBase64Url(change.ciphertext), folderId, keyVersion, revision };
    if (change.expectedRevision === 0) {
      await db.vaultItem.create({ data: { id, vaultId, ...data } });
    } else {
      await this.updateItem(change, {}, data);
      await db.vaultItemTag.deleteMany({ where: { itemId: id, vaultId } });
    }
    const unique = [...new Set(tagIds)];
    await db.vaultItemTag.createMany({
      data: unique.map((tagId) => ({ itemId: id, tagId, vaultId })),
    });
    const entries = [...(change.olderHistory ?? []), ...(history ? [history] : [])];
    const now = Date.now();
    await db.passwordHistory.createMany({
      data: entries.map((entry, index) => ({
        id: entry.id,
        itemId: id,
        keyVersion,
        ciphertext: fromBase64Url(entry.ciphertext),
        // The order decides which ones are kept.
        createdAt: new Date(now - entries.length + 1 + index),
      })),
    });
  }

  private async putNamed(
    change: Of<'put-folder'> | Of<'put-tag'>,
    revision: bigint,
  ): Promise<void> {
    const { db, vaultId, keyVersion } = this;
    const { id, expectedRevision } = change;
    const data = { nameCiphertext: fromBase64Url(change.ciphertext), keyVersion, revision };
    const where = this.expected(change);
    let count = 1;
    if (change.op === 'put-folder') {
      const folder = { ...data, parentId: change.parentId };
      if (expectedRevision === 0) await db.folder.create({ data: { id, vaultId, ...folder } });
      else ({ count } = await db.folder.updateMany({ where, data: folder }));
    } else if (expectedRevision === 0) {
      await db.tag.create({ data: { id, vaultId, ...data } });
    } else {
      ({ count } = await db.tag.updateMany({ where, data }));
    }
    if (count !== 1) throw new ApiException('outdated');
  }

  /** The row stays without its content, so that other devices learn of the deletion. */
  private async purgeItem(change: VaultChange, revision: bigint): Promise<void> {
    await this.updateItem(
      change,
      { deletedAt: { not: null } },
      { ciphertext: null, folderId: null, purgedAt: new Date(), revision },
    );
    await this.db.vaultItemTag.deleteMany({ where: { itemId: change.id, vaultId: this.vaultId } });
    await this.db.passwordHistory.deleteMany({ where: { itemId: change.id } });
    const files = { itemId: change.id, vaultId: this.vaultId };
    const rows = await this.db.attachment.findMany({ where: files, select: { storageKey: true } });
    await this.db.attachment.deleteMany({ where: files });
    this.lostFiles.push(...rows.map(({ storageKey }) => storageKey));
  }

  private async purgeNamed(
    change: Of<'purge-folder'> | Of<'purge-tag'>,
    revision: bigint,
  ): Promise<void> {
    const where = this.expected(change);
    const data = { nameCiphertext: null, purgedAt: new Date(), revision };
    const { count } =
      change.op === 'purge-folder'
        ? await this.db.folder.updateMany({ where, data: { ...data, parentId: null } })
        : await this.db.tag.updateMany({ where, data });
    if (count !== 1) throw new ApiException('outdated');
  }

  /** What must hold after all changes together, whatever their order was. */
  async check(changes: VaultChange[], quotaBytes: number): Promise<void> {
    const { db, vaultId } = this;
    const has = (...ops: VaultChange['op'][]) => changes.some(({ op }) => ops.includes(op));
    const gone = { purgedAt: { not: null } };
    // Nothing may point to something that is deleted. So a folder with items cannot be deleted.
    const lost =
      (await db.vaultItem.count({ where: { vaultId, folder: gone } })) +
      (await db.folder.count({ where: { vaultId, parent: gone } })) +
      (await db.vaultItemTag.count({ where: { vaultId, tag: gone } }));
    if (lost > 0) throw new ApiException('outdated');

    if (has('put-folder')) await this.checkFolderTree();
    if (changes.some(({ expectedRevision }) => expectedRevision === 0)) {
      const live = { where: { vaultId, purgedAt: null } };
      const full =
        (await db.vaultItem.count(live)) > VAULT_LIMITS.item ||
        (await db.folder.count(live)) > VAULT_LIMITS.folder ||
        (await db.tag.count(live)) > VAULT_LIMITS.tag;
      if (full) throw new ApiException('vault_full');
    }
    if (has('put-item', 'put-folder', 'put-tag')) await this.checkSpace(quotaBytes);
  }

  /** Large or endless records of one account must not fill the disk of all. */
  private async checkSpace(quotaBytes: number): Promise<void> {
    const { db, vaultId } = this;
    const [used] = await db.$queryRaw<{ bytes: bigint; rows: bigint }[]>`
      SELECT coalesce(sum(bytes), 0)::bigint AS bytes, count(*) AS rows FROM (
        SELECT octet_length("ciphertext") AS bytes FROM "VaultItem" WHERE "vaultId" = ${vaultId}::uuid
        UNION ALL
        SELECT octet_length("nameCiphertext") FROM "Folder" WHERE "vaultId" = ${vaultId}::uuid
        UNION ALL
        SELECT octet_length("nameCiphertext") FROM "Tag" WHERE "vaultId" = ${vaultId}::uuid
        UNION ALL
        SELECT octet_length(h."ciphertext") FROM "PasswordHistory" h
          JOIN "VaultItem" i ON i."id" = h."itemId" WHERE i."vaultId" = ${vaultId}::uuid
      ) records`;
    if (!used || used.bytes > quotaBytes || used.rows > MAX_VAULT_ROWS) {
      throw new ApiException('vault_full');
    }
  }

  private async checkFolderTree(): Promise<void> {
    const folders = await this.db.folder.findMany({
      where: { vaultId: this.vaultId, purgedAt: null },
      select: { id: true, parentId: true },
    });
    const parents = new Map(folders.map(({ id, parentId }) => [id, parentId]));
    for (const { id } of folders) {
      let depth = 1;
      // A loop is deeper than any limit.
      for (let parent = parents.get(id); parent; parent = parents.get(parent)) {
        if ((depth += 1) > MAX_FOLDER_DEPTH) throw new BadRequestException();
      }
    }
  }
}
