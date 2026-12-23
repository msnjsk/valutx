import { describe, expect, it } from 'vitest';
import { parseEnv } from './env.js';

const valid = { DATABASE_URL: 'postgresql://u:p@db/x', REDIS_URL: 'redis://cache:6379' };

describe('parseEnv', () => {
  it('defaults to the safe production posture', () => {
    expect(parseEnv(valid)).toMatchObject({
      NODE_ENV: 'production',
      API_HOST: '127.0.0.1',
      API_DOCS_ENABLED: false,
      TRUST_PROXY_HOPS: 0,
    });
  });

  it('names the bad variable without revealing its value', () => {
    const source = { ...valid, DATABASE_URL: 'mysql://root:hunter2@db/x' };
    expect(() => parseEnv(source)).toThrow('DATABASE_URL');
    expect(() => parseEnv(source)).not.toThrow(/hunter2/);
  });
});
