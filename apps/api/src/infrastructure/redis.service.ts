import { Inject, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { Redis } from 'ioredis';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.js';

const COUNT = `
local n = redis.call('INCR', KEYS[1])
if n == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
return {n, redis.call('TTL', KEYS[1])}`;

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
