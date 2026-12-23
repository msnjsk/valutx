import { describe, expect, it } from 'vitest';
import { parseEnv } from './env.js';

const minimal = {
  DATABASE_URL: 'postgresql://app:pw@localhost/db',
  REDIS_URL: 'redis://localhost',
  WEB_ORIGIN: 'https://vault.test',
  AUTH_SECRET: 'a'.repeat(64),
  TOTP_ENCRYPTION_KEY: 'b'.repeat(64),
};

describe('parseEnv', () => {
  it('defaults to the safe production posture', () => {
    expect(parseEnv(minimal)).toMatchObject({
      NODE_ENV: 'production',
      API_HOST: '127.0.0.1',
      API_DOCS_ENABLED: false,
      TRUST_PROXY_HOPS: 0,
    });
  });

  it('names invalid variables without revealing their values', () => {
    const parse = () =>
      parseEnv({
        ...minimal,
        DATABASE_URL: 'mysql://root:hunter2@db',
        AUTH_SECRET: 'hunter2',
        REDIS_URL: undefined,
      });
    expect(parse).toThrow(/DATABASE_URL.*REDIS_URL.*AUTH_SECRET/);
    expect(parse).not.toThrow(/hunter2/);
  });

  it('accepts plain HTTP on this computer only, and an origin without a path', () => {
    for (const WEB_ORIGIN of ['http://127.0.0.1:3100', 'http://localhost:3100']) {
      expect(parseEnv({ ...minimal, WEB_ORIGIN }).WEB_ORIGIN).toBe(WEB_ORIGIN);
    }
    for (const WEB_ORIGIN of ['http://vault.test', 'https://vault.test/', 'vault.test', '*']) {
      expect(() => parseEnv({ ...minimal, WEB_ORIGIN })).toThrow(/WEB_ORIGIN/);
    }
  });
});
