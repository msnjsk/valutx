import 'reflect-metadata';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { apiErrorBodySchema, readinessReportSchema } from '@vaultx/validation';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppModule } from './app.module.js';
import { configureApp } from './app.setup.js';
import { parseEnv } from './config/env.js';
import { PrismaService } from './infrastructure/prisma.service.js';
import { RedisService } from './infrastructure/redis.service.js';

let app: NestExpressApplication;
let logs: string[];
const prisma = { ping: vi.fn() };
const redis = { ping: vi.fn(), count: vi.fn(), noteRefusal: vi.fn() };

async function start(overrides: Record<string, string> = {}): Promise<void> {
  const env = parseEnv({
    NODE_ENV: 'test',
    DATABASE_URL: 'postgresql://unused:unused@localhost/unused',
    REDIS_URL: 'redis://localhost',
    WEB_ORIGIN: 'https://vault.test',
    AUTH_SECRET: 'a'.repeat(64),
    TOTP_ENCRYPTION_KEY: 'b'.repeat(64),
    ...overrides,
  });
  logs = [];
  const stream = { write: (line: string) => void logs.push(line) };
  const module = await Test.createTestingModule({ imports: [AppModule.forRoot(env, stream)] })
    .overrideProvider(PrismaService)
    .useValue(prisma)
    .overrideProvider(RedisService)
    .useValue(redis)
    .compile();
  app = module.createNestApplication<NestExpressApplication>();
  configureApp(app, env);
  // Test-only route standing in for a handler that fails with a sensitive message.
  app.use('/api/v1/boom', () => {
    throw new Error('hunter2');
  });
  await app.init();
}

beforeEach(async () => {
  prisma.ping.mockReset().mockResolvedValue(undefined);
  redis.ping.mockReset().mockResolvedValue(undefined);
  // Only a figure for the administrator: a failure here must not let the request through.
  redis.noteRefusal.mockReset().mockRejectedValue(new Error('down'));
  const counters = new Map<string, number>();
  redis.count.mockReset().mockImplementation((key: string) => {
    counters.set(key, (counters.get(key) ?? 0) + 1);
    return Promise.resolve({ count: counters.get(key), ttl: 60 });
  });
  await start();
});
afterEach(() => app.close());

describe('health', () => {
  it('stays alive while the database is down', async () => {
    prisma.ping.mockRejectedValue(new Error('refused'));
    await request(app.getHttpServer()).get('/api/v1/health/live').expect(200, { status: 'ok' });
  });

  it('reports ready when both dependencies answer', async () => {
    const response = await request(app.getHttpServer()).get('/api/v1/health/ready').expect(200);
    expect(readinessReportSchema.parse(response.body).status).toBe('ok');
  });

  it('returns 503 and says only which dependency is down', async () => {
    redis.ping.mockRejectedValue(new Error('connect ECONNREFUSED 10.0.0.7:6379'));
    const response = await request(app.getHttpServer()).get('/api/v1/health/ready').expect(503);
    expect(readinessReportSchema.parse(response.body).checks).toEqual({
      database: 'up',
      redis: 'down',
    });
    expect(response.text).not.toContain('10.0.0.7');
  });
});

describe('error responses', () => {
  it('uses the standard shape and does not echo the requested path', async () => {
    const response = await request(app.getHttpServer()).get('/api/v1/nope-123').expect(404);
    const { error } = apiErrorBodySchema.parse(response.body);
    expect(error.code).toBe('not_found');
    expect(error.requestId).toBe(response.headers['x-request-id']);
    expect(response.text).not.toContain('nope-123');
  });

  it('hides exception messages from the client and from the log', async () => {
    const response = await request(app.getHttpServer()).get('/api/v1/boom').expect(500);
    expect(response.text).not.toContain('hunter2');
    expect(logs.join('')).not.toContain('hunter2');
  });

  it('answers malformed JSON with 400, not 500, and does not quote it', async () => {
    const response = await request(app.getHttpServer())
      .post('/api/v1/anything')
      .set('content-type', 'application/json')
      .send('{"password":"hunter2"')
      .expect(400);
    expect(response.text).not.toContain('hunter2');
  });
});

describe('hardening', () => {
  it('logs the request without query, headers or body', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/log-check?token=query-secret')
      .set('authorization', 'Bearer header-secret')
      .set('cookie', 'sid=cookie-secret')
      .send({ password: 'body-secret' })
      .expect(404);
    const output = logs.join('');
    expect(output).toContain('/api/v1/log-check');
    expect(output).not.toMatch(/(query|header|cookie|body)-secret/);
  });

  it('ignores a client-supplied request id', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/v1/health/live')
      .set('x-request-id', 'forged');
    expect(response.headers['x-request-id']).not.toBe('forged');
  });

  it('sends restrictive headers and no CORS grant', async () => {
    const { headers } = await request(app.getHttpServer())
      .get('/api/v1/health/live')
      .set('origin', 'https://evil.example');
    expect(headers['content-security-policy']).toBe("default-src 'none';frame-ancestors 'none'");
    expect(headers['x-content-type-options']).toBe('nosniff');
    expect(headers['strict-transport-security']).toBeDefined();
    expect(headers['x-powered-by']).toBeUndefined();
    expect(headers['access-control-allow-origin']).toBeUndefined();
  });

  it('does not serve API documentation unless enabled', async () => {
    await request(app.getHttpServer()).get('/api/docs').expect(404);
  });

  it('rate limits, and forged X-Forwarded-For does not reset the counter', async () => {
    await app.close();
    await start({ RATE_LIMIT_PER_MINUTE: '2' });
    const hit = (ip: string) =>
      request(app.getHttpServer()).get('/api/v1/health/live').set('x-forwarded-for', ip);
    await hit('1.1.1.1').expect(200);
    await hit('2.2.2.2').expect(200);
    const blocked = await hit('3.3.3.3').expect(429);
    expect(apiErrorBodySchema.parse(blocked.body).error.code).toBe('too_many_requests');
  });
});
