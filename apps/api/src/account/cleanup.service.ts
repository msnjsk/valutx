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
    const run = () =>
      void this.run().catch(() => this.logger.warn('Cleanup failed; it runs again in an hour'));
    this.timer = setInterval(run, HOUR_MS);
    run();
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
  }

  async run(now = Date.now()): Promise<void> {
    const daysAgo = (days: number) => new Date(now - days * DAY_MS);
    const ended = daysAgo(SESSION_RETENTION_DAYS);
    await this.prisma.emailVerification.deleteMany({ where: { expiresAt: { lt: new Date(now) } } });
    await this.prisma.userSession.deleteMany({
      where: { OR: [{ expiresAt: { lt: ended } }, { revokedAt: { lt: ended } }] },
    });
    await this.prisma.auditLog.deleteMany({
      where: { createdAt: { lt: daysAgo(AUDIT_RETENTION_DAYS) } },
    });
    await this.prisma.notification.deleteMany({
      where: { createdAt: { lt: daysAgo(NOTIFICATION_RETENTION_DAYS) } },
    });
    await this.vault.purgeExpired(now);
    await this.files.removeStale(now);
    await this.shares.clean(now);
    await this.emergency.releaseDue({}, now);
  }
}
