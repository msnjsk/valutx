import { ForbiddenException, Inject, Injectable, Logger } from '@nestjs/common';
import type { BreachRange } from '@vaultx/validation';
import type { AuthContext } from '../auth/client.js';
import { LIMITS } from '../auth/limits.js';
import { ApiException } from '../common/api.exception.js';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.js';
import { PrismaService } from '../infrastructure/prisma.service.js';
import { RateLimiter } from '../infrastructure/rate-limiter.js';
import { RangeSource } from './range-source.js';

/**
 * Passes on parts of fingerprints. They say something about the passwords of a user (threat T31), so
 * they are neither stored, cached nor logged here.
 */
@Injectable()
export class BreachesService {
  private readonly logger = new Logger(BreachesService.name);

  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
    @Inject(RangeSource) private readonly source: RangeSource,
  ) {}

  async ranges({ userId }: AuthContext, prefixes: string[]): Promise<{ ranges: BreachRange[] }> {
    if (!this.env.BREACH_CHECK_ENABLED) throw new ApiException('breach_check_unavailable');
    const settings = await this.prisma.userSecuritySettings.findUnique({ where: { userId } });
    // Without consent nothing goes to another service, even if a client asks for it by mistake.
    if (!settings?.breachCheckEnabled) throw new ForbiddenException();
    await this.limiter.hit(LIMITS.breachCheck, userId);
    try {
      const ranges = await Promise.all(
        [...new Set(prefixes)].map(async (prefix) => ({
          prefix,
          entries: await this.source.fetch(prefix),
        })),
      );
      return { ranges };
    } catch {
      this.logger.warn('The breach service did not answer');
      throw new ApiException('breach_check_unavailable');
    }
  }
}
