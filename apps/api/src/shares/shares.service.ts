import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import {
  checkVerifier,
  createVerifier,
  hashRandomSecret,
  matchesRandomSecret,
} from '@vaultx/crypto/server';
import {
  type CreateShare,
  MAX_ACTIVE_SHARES,
  MAX_SHARES,
  type openShareRequestSchema,
  type OwnShare,
  type ShareState,
} from '@vaultx/validation';
import { isIPv6 } from 'node:net';
import type { z } from 'zod';
import { audit } from '../auth/audit.js';
import type { AuthContext, ClientInfo } from '../auth/client.js';
import { isUniqueViolation } from '../auth/credentials.js';
import { LIMITS } from '../auth/limits.js';
import { notify } from '../auth/notify.js';
import { ApiException } from '../common/api.exception.js';
import { fromBase64Url, toBase64Url } from '../common/zod.js';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.js';
import type { Prisma, Share } from '../generated/prisma/client.js';
import { PrismaService } from '../infrastructure/prisma.service.js';
import { networkOf, RateLimiter } from '../infrastructure/rate-limiter.js';
import { Mailer } from '../mail/mailer.js';
import * as messages from '../mail/messages.js';
import { vaultStorage } from '../vault/storage.js';

const HOUR_MS = 60 * 60 * 1000;
/** Ended shares stay in the owner's list for a while, without their content. */
const KEEP_MS = 30 * 24 * HOUR_MS;
const EMPTY = new Uint8Array(0);

/** Rough on purpose: enough to notice a stranger, not enough to follow a person. */
export function networkPrefix(address: string): string | null {
  if (!address) return null;
  if (isIPv6(address)) return `${networkOf(address).split(':').slice(0, 3).join(':')}::/48`;
  return `${address.split('.').slice(0, 3).join('.')}.0/24`;
}

const isUsedUp = ({ maxAccesses, accessCount }: Share) =>
  maxAccesses !== null && accessCount >= maxAccesses;
function statusOf(share: Share, now: number): OwnShare['status'] {
  if (share.revokedAt) return 'revoked';
  if (isUsedUp(share)) return 'used';
  return share.expiresAt && share.expiresAt.getTime() <= now ? 'expired' : 'active';
}
const active = (now: Date): Prisma.ShareWhereInput => ({
  revokedAt: null,
  OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
});

@Injectable()
export class SharesService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
    @Inject(Mailer) private readonly mailer: Mailer,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async create(auth: AuthContext, input: CreateShare, client: ClientInfo): Promise<void> {
    if (vaultStorage(this.env) === 'closed') throw new ApiException('vault_closed');
    const { userId, deviceId } = auth;
    const { password, hours } = input;
    const now = Date.now();
    const passwordVerifier = password
      ? await createVerifier(fromBase64Url(password.authenticationKey))
      : null;
    await this.prisma
      .$transaction(async (db) => {
        const vault = await db.vault.update({
          where: { ownerId: userId },
          data: { revision: { increment: 0 } },
        });
        if (vault.keyVersion !== input.keyVersion) throw new ApiException('outdated');
        const open = await db.share.count({ where: { ownerId: userId, ...active(new Date(now)) } });
        if (open >= MAX_ACTIVE_SHARES) throw new ApiException('vault_full');
        // Ended ones stay in the list for a while, and they need space as well.
        const all = await db.share.count({ where: { ownerId: userId } });
        if (all >= MAX_SHARES) throw new ApiException('vault_full');
        await db.share.create({
          data: {
            id: input.id,
            ownerId: userId,
            payloadCiphertext: fromBase64Url(input.payload),
            infoCiphertext: fromBase64Url(input.info),
            keyVersion: input.keyVersion,
            accessTokenHash: hashRandomSecret(fromBase64Url(input.accessToken)),
            passwordSalt: password ? fromBase64Url(password.salt) : null,
            passwordVerifier,
            maxAccesses: input.oneTime ? 1 : null,
            expiresAt: hours === null ? null : new Date(now + hours * HOUR_MS),
          },
        });
        await audit(db, 'share.created', { userId, deviceId, ip: client.ip });
      })
      .catch((error: unknown) => {
        throw isUniqueViolation(error) ? new ApiException('outdated') : error;
      });
  }

  async list(auth: AuthContext): Promise<OwnShare[]> {
    const now = Date.now();
    const rows = await this.prisma.share.findMany({
      where: { ownerId: auth.userId },
      orderBy: { createdAt: 'desc' },
      include: { accesses: { orderBy: { accessedAt: 'desc' }, take: 20 } },
    });
    return rows.map((row) => ({
      id: row.id,
      info: toBase64Url(row.infoCiphertext),
      keyVersion: row.keyVersion,
      createdAt: row.createdAt.toISOString(),
      expiresAt: row.expiresAt?.toISOString() ?? null,
      oneTime: row.maxAccesses !== null,
      hasPassword: row.passwordVerifier !== null,
      status: statusOf(row, now),
      accesses: row.accesses.map(({ accessedAt, granted, ipPrefix }) => ({
        at: accessedAt.toISOString(),
        granted,
        network: ipPrefix,
      })),
    }));
  }

  /** The content is deleted at once, not only marked. */
  async revoke(auth: AuthContext, id: string, client: ClientInfo): Promise<void> {
    const { userId, deviceId } = auth;
    await this.prisma.$transaction(async (db) => {
      const { count } = await db.share.updateMany({
        where: { id, ownerId: userId, revokedAt: null },
        data: { revokedAt: new Date(), payloadCiphertext: EMPTY },
      });
      if (count !== 1) throw new NotFoundException();
      await audit(db, 'share.revoked', { userId, deviceId, ip: client.ip });
    });
  }

  // ---------------------------------------------------------------- For the person with the link

  /** One answer for everything that cannot be opened, so that ids and states cannot be explored. */
  private async find(id: string, accessToken: string, client: ClientInfo): Promise<Share> {
    await this.limiter.hit(LIMITS.shareByAddress, networkOf(client.ip));
    const share = await this.prisma.share.findUnique({ where: { id } });
    const isRight = share && matchesRandomSecret(fromBase64Url(accessToken), share.accessTokenHash);
    if (!isRight || statusOf(share, Date.now()) !== 'active') {
      throw new ApiException('share_unavailable');
    }
    return share;
  }

  /** Does not count as opening, so that a preview or a look does not use up a one-time share. */
  async look(id: string, accessToken: string, client: ClientInfo): Promise<ShareState> {
    const share = await this.find(id, accessToken, client);
    return {
      passwordSalt: share.passwordSalt && toBase64Url(share.passwordSalt),
      oneTime: share.maxAccesses !== null,
      expiresAt: share.expiresAt?.toISOString() ?? null,
    };
  }

  async open(
    id: string,
    input: z.infer<typeof openShareRequestSchema>,
    client: ClientInfo,
  ): Promise<{ payload: string }> {
    const share = await this.find(id, input.accessToken, client);
    const log = { shareId: id, ipPrefix: networkPrefix(client.ip) };
    if (share.passwordVerifier !== null) {
      // Only somebody with the link gets here, so strangers cannot use up these attempts.
      await this.limiter.hit(LIMITS.sharePassword, id);
      const key = input.passwordAuthenticationKey;
      const isRight =
        key !== null && (await checkVerifier(share.passwordVerifier, fromBase64Url(key)));
      if (!isRight) {
        await this.prisma.shareAccess.create({ data: { ...log, granted: false } });
        throw new ApiException('share_password_wrong');
      }
      await this.limiter.reset(LIMITS.sharePassword, id);
    }
    const { ownerId } = share;
    const count = await this.prisma.$transaction(async (db) => {
      // Condition and count in one statement: of two requests at once, only one gets the last access.
      const [row] = await db.$queryRaw<{ accessCount: number }[]>`
        UPDATE "Share" SET "accessCount" = "accessCount" + 1,
          "payloadCiphertext" = CASE WHEN "accessCount" + 1 = "maxAccesses" THEN ''::bytea
            ELSE "payloadCiphertext" END
        WHERE "id" = ${id}::uuid AND "revokedAt" IS NULL
          AND ("expiresAt" IS NULL OR "expiresAt" > now())
          AND ("maxAccesses" IS NULL OR "accessCount" < "maxAccesses")
        RETURNING "accessCount"`;
      if (!row) throw new ApiException('share_unavailable');
      await db.shareAccess.create({ data: { ...log, granted: true } });
      // The first time only: a link without a limit could otherwise fill the list.
      if (row.accessCount === 1) {
        await audit(db, 'share.opened', { userId: ownerId, ip: '' });
        await notify(db, ownerId, 'share.opened');
      }
      return row.accessCount;
    });
    if (count === 1) await this.tellOwner(ownerId);
    return { payload: toBase64Url(share.payloadCiphertext) };
  }

  private async tellOwner(ownerId: string): Promise<void> {
    const owner = await this.prisma.user.findUnique({
      where: { id: ownerId },
      select: { email: true, securitySettings: { select: { shareMailEnabled: true } } },
    });
    if (owner && owner.securitySettings?.shareMailEnabled !== false) {
      this.mailer.send({ to: owner.email, ...messages.shareOpened(this.env.WEB_ORIGIN) });
    }
  }

  /** Run by the cleanup. */
  async clean(now = Date.now()): Promise<void> {
    await this.prisma.share.updateMany({
      where: { expiresAt: { lte: new Date(now) }, payloadCiphertext: { not: EMPTY } },
      data: { payloadCiphertext: EMPTY },
    });
    const old = { lt: new Date(now - KEEP_MS) };
    await this.prisma.share.deleteMany({
      where: {
        OR: [
          { expiresAt: old },
          { revokedAt: old },
          // Used up: no access since then.
          {
            payloadCiphertext: EMPTY,
            createdAt: old,
            accesses: { none: { accessedAt: { gte: old.lt } } },
          },
        ],
      },
    });
  }
}
