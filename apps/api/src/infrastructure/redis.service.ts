import { Inject, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { Redis } from 'ioredis';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.js';

const COUNT = `
local n = redis.call('INCR', KEYS[1])
if n == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
return {n, redis.call('TTL', KEYS[1])}`;

const HOUR_MS = 60 * 60 * 1000;
const refusedKey = (time: number) => `refused:${Math.floor(time / HOUR_MS)}`;

@Injectable()
export class RedisService implements OnModuleDestroy {
  private readonly logger = new Logger(RedisService.name);
  private readonly client: Redis;

  constructor(@Inject(ENV) env: Env) {
    this.client = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 1, connectTimeout: 3_000 });
    this.client.on('error', (error: Error & { code?: string }) => {
      this.logger.warn({ code: error.code ?? error.name }, 'Redis connection error');
    });
  }

  async ping(): Promise<void> {
    await this.client.ping();
  }

  /** Adds one and returns the count. The window starts with the first hit and does not slide. */
  async count(key: string, windowSeconds: number): Promise<{ count: number; ttl: number }> {
    const [count, ttl] = (await this.client.eval(COUNT, 1, key, windowSeconds)) as [number, number];
    return { count, ttl };
  }

  /** For the administrator. Names of limits only, not who was refused. */
  async noteRefusal(limit: string, now = Date.now()): Promise<void> {
    const key = refusedKey(now);
    await this.client
      .multi()
      .hincrby(key, limit, 1)
      .expire(key, 25 * 60 * 60)
      .exec();
  }

  /** Of the last 24 hours, by limit. */
  async refusals(now = Date.now()): Promise<{ limit: string; count: number }[]> {
    const hours = Array.from({ length: 24 }, (_, ago) => refusedKey(now - ago * HOUR_MS));
    const sums = new Map<string, number>();
    for (const row of await Promise.all(hours.map((key) => this.client.hgetall(key)))) {
      for (const [limit, count] of Object.entries(row)) {
        sums.set(limit, (sums.get(limit) ?? 0) + Number(count));
      }
    }
    return [...sums].sort().map(([limit, count]) => ({ limit, count }));
  }

  async remove(...keys: string[]): Promise<void> {
    await this.client.del(...keys);
  }

  async store(key: string, value: string, ttlSeconds: number): Promise<void> {
    await this.client.set(key, value, 'EX', ttlSeconds);
  }

  /** Reads and deletes in one step, so a value can be used only once. */
  async take(key: string): Promise<string | null> {
    return this.client.getdel(key);
  }

  onModuleDestroy(): void {
    this.client.disconnect();
  }
}
