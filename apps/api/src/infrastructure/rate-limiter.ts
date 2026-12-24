import { isIPv6 } from 'node:net';
import {
  type CanActivate,
  type ExecutionContext,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { pseudonym } from '@vaultx/crypto/server';
import type { Request, Response } from 'express';
import { ApiException } from '../common/api.exception.js';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.js';
import { RedisService } from './redis.service.js';

export interface Limit {
  name: string;
  max: number;
  windowSeconds: number;
}

/** One IPv6 user usually has a whole /64, so single addresses would not limit anything. */
export function networkOf(address: string): string {
  const ip = address.replace(/^::ffff:(?=\d+\.)/i, '');
  if (!isIPv6(ip)) return ip;
  const [head = '', tail] = ip.split('::');
  const start = head.split(':').filter(Boolean);
  const end = (tail ?? '').split(':').filter(Boolean);
  const zeros = tail === undefined ? [] : Array<string>(8 - start.length - end.length).fill('0');
  return [...start, ...zeros, ...end]
    .slice(0, 4)
    .map((part) => part.toLowerCase().replace(/^0+(?=.)/, ''))
    .join(':');
}

@Injectable()
export class RateLimiter {
  constructor(
    @Inject(RedisService) private readonly redis: RedisService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** Counts the attempt before the work, so parallel attempts cannot slip through. */
  async hit(limit: Limit, subject: string): Promise<void> {
    let result: { count: number; ttl: number };
    try {
      result = await this.redis.count(this.key(limit, subject), limit.windowSeconds);
    } catch {
      // Without counters, passwords could be guessed without limit. Refuse instead.
      throw new ServiceUnavailableException();
    }
    if (result.count > limit.max) {
      void this.redis.noteRefusal(limit.name).catch(() => undefined);
      throw new ApiException('too_many_attempts', Math.max(1, result.ttl));
    }
  }

  async reset(limit: Limit, subject: string): Promise<void> {
    // Not worth failing a correct sign-in for: the counter expires.
    await this.redis.remove(this.key(limit, subject)).catch(() => undefined);
  }

  private key(limit: Limit, subject: string): string {
    // Emails and addresses are not written to Redis.
    return `limit:${limit.name}:${pseudonym(this.env.AUTH_SECRET, subject)}`;
  }
}

/** General limit for every request. Sign-in has its own, stricter limits in the auth module. */
@Injectable()
export class RateLimitGuard implements CanActivate {
  private readonly logger = new Logger(RateLimitGuard.name);

  constructor(
    @Inject(RedisService) private readonly redis: RedisService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const http = context.switchToHttp();
    const ip = networkOf(http.getRequest<Request>().ip ?? 'unknown');
    try {
      const key = `limit:all:${pseudonym(this.env.AUTH_SECRET, ip)}`;
      const { count, ttl } = await this.redis.count(key, 60);
      if (count <= this.env.RATE_LIMIT_PER_MINUTE) return true;
      void this.redis.noteRefusal('all').catch(() => undefined);
      http.getResponse<Response>().setHeader('Retry-After', Math.max(1, ttl));
    } catch {
      // Health checks and signed-in users keep working while Redis is down.
      this.logger.warn('Rate limit not applied: Redis is not available');
      return true;
    }
    throw new HttpException('', HttpStatus.TOO_MANY_REQUESTS);
  }
}
