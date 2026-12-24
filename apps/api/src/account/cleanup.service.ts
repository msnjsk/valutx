import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.js';
import { PrismaService } from '../infrastructure/prisma.service.js';
import { EmergencyService } from '../emergency/emergency.service.js';
import { FilesService } from '../files/files.service.js';
import { SharesService } from '../shares/shares.service.js';
import { VaultService } from '../vault/vault.service.js';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
/** Contains IP addresses, so it is not kept for longer than it is useful. */
export const AUDIT_RETENTION_DAYS = 180;
const NOTIFICATION_RETENTION_DAYS = 90;
const SESSION_RETENTION_DAYS = 30;

/** Deletes what has expired. Safe to run in several API processes at once. */
@Injectable()
export class CleanupService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(CleanupService.name);
  private timer: NodeJS.Timeout | undefined;

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(VaultService) private readonly vault: VaultService,
    @Inject(FilesService) private readonly files: FilesService,
    @Inject(SharesService) private readonly shares: SharesService,
    @Inject(EmergencyService) private readonly emergency: EmergencyService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  onApplicationBootstrap(): void {
    if (this.env.NODE_ENV === 'test') return;
    const run = () => void this.run();
    this.timer = setInterval(run, HOUR_MS);
    run();
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
  }

  /** Each step on its own: one that fails must not hold back the others. */
  async run(now = Date.now()): Promise<void> {
    const daysAgo = (days: number) => ({ lt: new Date(now - days * DAY_MS) });
    const ended = daysAgo(SESSION_RETENTION_DAYS);
    const { prisma } = this;
    const steps: Record<string, () => Promise<unknown>> = {
      // First, because somebody waits for it.
      emergency: () => this.emergency.releaseDue({}, now),
      registrations: () =>
        prisma.emailVerification.deleteMany({ where: { expiresAt: { lt: new Date(now) } } }),
      sessions: () =>
        prisma.userSession.deleteMany({
          where: { OR: [{ expiresAt: ended }, { revokedAt: ended }] },
        }),
      audit: () =>
        prisma.auditLog.deleteMany({ where: { createdAt: daysAgo(AUDIT_RETENTION_DAYS) } }),
      notifications: () =>
        prisma.notification.deleteMany({
          where: { createdAt: daysAgo(NOTIFICATION_RETENTION_DAYS) },
        }),
      trash: () => this.vault.purgeExpired(now),
      uploads: () => this.files.removeStale(now),
      shares: () => this.shares.clean(now),
    };
    for (const [step, work] of Object.entries(steps)) {
      try {
        await work();
      } catch {
        this.logger.error({ step }, 'A cleanup step failed; it runs again in an hour');
      }
    }
  }
}
