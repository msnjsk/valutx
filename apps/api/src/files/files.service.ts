import { randomUUID } from 'node:crypto';
import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import {
  type AttachmentRecord,
  type Attachments,
  type CreateAttachment,
  MAX_ATTACHMENTS_PER_ITEM,
  UPLOAD_SEGMENT_BYTES,
} from '@vaultx/validation';
import { isUniqueViolation } from '../auth/credentials.js';
import { ApiException } from '../common/api.exception.js';
import { fromBase64Url, toBase64Url } from '../common/zod.js';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../infrastructure/prisma.service.js';
import { vaultStorage } from '../vault/storage.js';
import { FileStore } from './file-store.js';

const MIB = 1024 * 1024;
const UPLOAD_TIME_MS = 24 * 60 * 60 * 1000;

/** Length of a segment of a file, or null if the file has no such segment. */
function segmentLength(size: number, index: number): number | null {
  const start = index * UPLOAD_SEGMENT_BYTES;
  return start < size ? Math.min(UPLOAD_SEGMENT_BYTES, size - start) : null;
}

/** Every query names the owner, so a file of somebody else behaves like one that does not exist. */
@Injectable()
export class FilesService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(FileStore) private readonly store: FileStore,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async list(ownerId: string): Promise<Attachments> {
    const where = { vault: { ownerId } };
    const rows = await this.prisma.attachment.findMany({
      where: { ...where, uploadedAt: { not: null } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    const sum = await this.prisma.attachment.aggregate({ where, _sum: { ciphertextSize: true } });
    return {
      attachments: rows.map((row): AttachmentRecord => ({
        id: row.id,
        itemId: row.itemId,
        keyVersion: row.keyVersion,
        metadata: toBase64Url(row.metadataCiphertext),
        wrappedFileKey: toBase64Url(row.wrappedFileKey),
        size: Number(row.ciphertextSize),
        createdAt: row.createdAt.toISOString(),
      })),
      usedBytes: Number(sum._sum.ciphertextSize ?? 0n),
      quotaBytes: this.env.ATTACHMENT_QUOTA_MB * MIB,
      maxFileBytes: this.env.ATTACHMENT_MAX_MB * MIB,
    };
  }

  /** Reserves the space. The file does not appear in lists before `complete`. */
  async create(ownerId: string, input: CreateAttachment): Promise<void> {
    if (vaultStorage(this.env) === 'closed') throw new ApiException('vault_closed');
    if (input.size > this.env.ATTACHMENT_MAX_MB * MIB) throw new ApiException('file_too_large');
    const { id, itemId, keyVersion, size } = input;
    await this.prisma
      .$transaction(async (db) => {
        // Locks the row: two uploads at once cannot both take the last free space.
        const vault = await db.vault.update({
          where: { ownerId },
          data: { revision: { increment: 0 } },
        });
        if (vault.keyVersion !== keyVersion) throw new ApiException('outdated');
        const item = { id: itemId, vaultId: vault.id, purgedAt: null };
        if ((await db.vaultItem.count({ where: item })) !== 1) throw new ApiException('outdated');
        const { _sum, _count } = await db.attachment.aggregate({
          where: { vaultId: vault.id },
          _sum: { ciphertextSize: true },
          _count: true,
        });
        const used = Number(_sum.ciphertextSize ?? 0n);
        // Small files need rows as well, so their number is limited too.
        const isFull = used + size > this.env.ATTACHMENT_QUOTA_MB * MIB || _count >= 5000;
        const ofItem = await db.attachment.count({ where: { itemId } });
        if (isFull || ofItem >= MAX_ATTACHMENTS_PER_ITEM) throw new ApiException('storage_full');
        await db.attachment.create({
          data: {
            id,
            itemId,
            vaultId: vault.id,
            keyVersion,
            metadataCiphertext: fromBase64Url(input.metadata),
            wrappedFileKey: fromBase64Url(input.wrappedFileKey),
            storageKey: randomUUID(),
            ciphertextSize: BigInt(size),
          },
        });
      })
      .catch((error: unknown) => {
        throw isUniqueViolation(error) ? new ApiException('outdated') : error;
      });
  }

  private async find(ownerId: string, id: string, isComplete: boolean) {
    const row = await this.prisma.attachment.findFirst({
      where: { id, vault: { ownerId }, uploadedAt: isComplete ? { not: null } : null },
    });
    if (!row) throw new NotFoundException();
    return { key: row.storageKey, size: Number(row.ciphertextSize) };
  }

  /**
   * Holds the row while the file is used. Deleting or completing the upload waits for it, so no file
   * is written after its row is gone: that would fill the disk without counting for anybody.
   */
  private async whileOpen(key: string, work: (db: Prisma.TransactionClient) => Promise<void>) {
    await this.prisma.$transaction(
      async (db) => {
        const rows = await db.$queryRaw<unknown[]>`
          SELECT 1 FROM "Attachment"
          WHERE "storageKey" = ${key} AND "uploadedAt" IS NULL FOR UPDATE`;
        if (rows.length !== 1) throw new NotFoundException();
        await work(db);
      },
      { timeout: 30_000, maxWait: 10_000 },
    );
  }

  /** In order. A segment can be sent again, but never after `complete`. */
  async writeSegment(ownerId: string, id: string, index: number, data: unknown): Promise<void> {
    const { key, size } = await this.find(ownerId, id, false);
    const length = segmentLength(size, index);
    if (!Buffer.isBuffer(data) || data.length !== length) throw new BadRequestException();
    const position = index * UPLOAD_SEGMENT_BYTES;
    await this.whileOpen(key, async () => {
      if ((await this.store.size(key)) < position) throw new ApiException('outdated');
      await this.store.write(key, position, data);
    });
  }

  async complete(ownerId: string, id: string): Promise<void> {
    const { key, size } = await this.find(ownerId, id, false);
    await this.whileOpen(key, async (db) => {
      if ((await this.store.size(key)) !== size) throw new ApiException('outdated');
      await db.attachment.update({ where: { storageKey: key }, data: { uploadedAt: new Date() } });
    });
  }

  async readSegment(ownerId: string, id: string, index: number): Promise<Buffer> {
    const { key, size } = await this.find(ownerId, id, true);
    const length = segmentLength(size, index);
    if (length === null) throw new NotFoundException();
    const data = await this.store.read(key, index * UPLOAD_SEGMENT_BYTES, length);
    if (!data) throw new NotFoundException();
    return data;
  }

  /** Finished or not. */
  async remove(ownerId: string, id: string): Promise<void> {
    const row = await this.prisma.attachment.findFirst({ where: { id, vault: { ownerId } } });
    if (!row) throw new NotFoundException();
    await this.prisma.attachment.deleteMany({ where: { id, storageKey: row.storageKey } });
    await this.store.remove([row.storageKey]);
  }

  /** Uploads that nobody finished. Run by the cleanup. */
  async removeStale(now = Date.now()): Promise<void> {
    const where = { uploadedAt: null, createdAt: { lt: new Date(now - UPLOAD_TIME_MS) } };
    for (const { id, storageKey } of await this.prisma.attachment.findMany({ where })) {
      const { count } = await this.prisma.attachment.deleteMany({
        where: { id, uploadedAt: null },
      });
      if (count === 1) await this.store.remove([storageKey]);
    }
  }
}
