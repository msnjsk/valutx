import { Inject, Injectable } from '@nestjs/common';
import {
  type AdminAccounts,
  type AdminEvents,
  type AdminOverview,
  LAST_BACKUP,
  lastBackupSchema,
} from '@vaultx/validation';
import { audit } from '../auth/audit.js';
import type { AuthContext, ClientInfo } from '../auth/client.js';
import { SESSION_IDLE_MS } from '../auth/session.service.js';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.js';
import { FileStore } from '../files/file-store.js';
import { HealthService } from '../health/health.service.js';
import { PrismaService } from '../infrastructure/prisma.service.js';
import { RedisService } from '../infrastructure/redis.service.js';
import { Mailer } from '../mail/mailer.js';
import { vaultStorage } from '../vault/storage.js';
import { APP_VERSION } from '../version.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const PAGE = 50;
const EVENTS = 100;

const orNull = <T>(work: Promise<T>): Promise<T | null> => work.catch(() => null);

@Injectable()
export class AdminService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(RedisService) private readonly redis: RedisService,
    @Inject(HealthService) private readonly health: HealthService,
    @Inject(FileStore) private readonly files: FileStore,
    @Inject(Mailer) private readonly mailer: Mailer,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async overview(now = Date.now()): Promise<AdminOverview> {
    const { prisma, env } = this;
    const [
      { checks },
      size,
      files,
      space,
      total,
      withTwoFactor,
      openSessions,
      events,
      refused,
      row,
    ] = await Promise.all([
      this.health.readiness(),
      prisma.$queryRaw<{ bytes: bigint }[]>`
          SELECT pg_database_size(current_database()) AS bytes`,
      prisma.attachment.aggregate({ _sum: { ciphertextSize: true }, _count: true }),
      orNull(this.files.space()),
      prisma.user.count(),
      prisma.user.count({ where: { twoFactor: { enabledAt: { not: null } } } }),
      prisma.userSession.count({
        where: {
          revokedAt: null,
          expiresAt: { gt: new Date(now) },
          lastUsedAt: { gt: new Date(now - SESSION_IDLE_MS) },
        },
      }),
      prisma.auditLog.groupBy({
        by: ['event'],
        where: { createdAt: { gt: new Date(now - DAY_MS) } },
        _count: true,
        orderBy: { event: 'asc' },
      }),
      orNull(this.redis.refusals(now)),
      prisma.serverConfiguration.findUnique({ where: { key: LAST_BACKUP } }),
    ]);
    return {
      server: {
        version: APP_VERSION,
        node: process.versions.node,
        startedAt: new Date(now - process.uptime() * 1000).toISOString(),
        time: new Date(now).toISOString(),
      },
      database: { status: checks.database, bytes: size[0] ? Number(size[0].bytes) : null },
      redis: { status: checks.redis },
      files: {
        count: files._count,
        bytes: Number(files._sum.ciphertextSize ?? 0n),
        diskFreeBytes: space?.freeBytes ?? null,
        diskTotalBytes: space?.totalBytes ?? null,
      },
      accounts: { total, withTwoFactor, openSessions },
      settings: {
        webOrigin: env.WEB_ORIGIN,
        registration: env.REGISTRATION_ENABLED,
        mail: this.mailer.available,
        breachCheck: env.BREACH_CHECK_ENABLED,
        vaultStorage: vaultStorage(env),
        requestsPerMinute: env.RATE_LIMIT_PER_MINUTE,
        vaultQuotaMb: env.VAULT_QUOTA_MB,
        fileMaxMb: env.ATTACHMENT_MAX_MB,
        fileQuotaMb: env.ATTACHMENT_QUOTA_MB,
      },
      events: events.map(({ event, _count }) => ({ event, count: _count })),
      refused,
      lastBackup: lastBackupSchema.safeParse(row?.value).data ?? null,
    };
  }

  async accounts(auth: AuthContext, client: ClientInfo, after?: string): Promise<AdminAccounts> {
    if (!after) await this.note(auth, client, 'admin.accounts_viewed');
    const rows = await this.prisma.user.findMany({
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: PAGE + 1,
      ...(after ? { cursor: { id: after }, skip: 1 } : {}),
      // Named one by one, so that no wrapped key or verifier gets here by accident.
      select: {
        id: true,
        email: true,
        status: true,
        role: true,
        createdAt: true,
        twoFactor: { select: { enabledAt: true } },
        devices: { select: { lastActiveAt: true }, orderBy: { lastActiveAt: 'desc' }, take: 1 },
        vault: {
          select: {
            _count: { select: { items: { where: { purgedAt: null } } } },
            id: true,
          },
        },
      },
    });
    const page = rows.slice(0, PAGE);
    const used = await this.prisma.attachment.groupBy({
      by: ['vaultId'],
      where: { vaultId: { in: page.flatMap(({ vault }) => (vault ? [vault.id] : [])) } },
      _sum: { ciphertextSize: true },
    });
    const bytesOf = new Map(
      used.map((row) => [row.vaultId, Number(row._sum.ciphertextSize ?? 0n)]),
    );
    return {
      accounts: page.map(({ id, email, status, role, createdAt, twoFactor, devices, vault }) => ({
        id,
        email,
        status,
        isAdmin: role === 'ADMIN',
        twoFactor: Boolean(twoFactor?.enabledAt),
        createdAt: createdAt.toISOString(),
        lastActiveAt: devices[0]?.lastActiveAt.toISOString() ?? null,
        items: vault?._count.items ?? 0,
        fileBytes: bytesOf.get(vault?.id ?? '') ?? 0,
      })),
      next: rows.length > PAGE ? (page.at(-1)?.id ?? null) : null,
    };
  }

  async events(auth: AuthContext, client: ClientInfo): Promise<AdminEvents> {
    await this.note(auth, client, 'admin.events_viewed');
    const rows = await this.prisma.auditLog.findMany({
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: EVENTS,
      include: { user: { select: { email: true } } },
    });
    return {
      events: rows.map(({ id, event, createdAt, ipAddress, user }) => ({
        id,
        event,
        createdAt: createdAt.toISOString(),
        ipAddress,
        email: user?.email ?? null,
      })),
    };
  }

  /** Administrators see who else looked. */
  private note(
    { userId, deviceId }: AuthContext,
    { ip }: ClientInfo,
    event: 'admin.accounts_viewed' | 'admin.events_viewed',
  ) {
    return audit(this.prisma, event, { userId, deviceId, ip });
  }
}
