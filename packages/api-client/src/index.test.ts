import { describe, expect, it, vi } from 'vitest';
import { createApiClient } from './index.js';

function clientReturning(status: number, body: string) {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response(body, { status }));
  return { fetch, client: createApiClient({ baseUrl: '/api/v1', fetch }) };
}
const degraded = { status: 'degraded', version: '1', checks: { database: 'down', redis: 'up' } };

describe('createApiClient', () => {
  it('returns a degraded readiness report although the status is 503', async () => {
    const { client, fetch } = clientReturning(503, JSON.stringify(degraded));
    await expect(client.readiness()).resolves.toEqual(degraded);
    expect(fetch).toHaveBeenCalledWith('/api/v1/health/ready', expect.anything());
  });

  it('exposes the server error code and request id', async () => {
    const error = { code: 'too_many_requests', message: 'Slow down', requestId: 'r1' };
    const { client } = clientReturning(429, JSON.stringify({ error }));
    await expect(client.liveness()).rejects.toMatchObject({ status: 429, ...error });
  });

  it.each(['<html>proxy page</html>', '{"status":"ok","extra":1}'])(
    'rejects a 200 whose body does not match the contract: %s',
    async (body) => {
      const { client } = clientReturning(200, body);
      await expect(client.liveness()).rejects.toMatchObject({ code: 'invalid_response' });
    },
  );
});

describe('sessions', () => {
  it('reports an ended session, and how long to wait after too many attempts', async () => {
    const onSignedOut = vi.fn();
    const answer = (status: number, code: string, headers = {}) => {
      const error = { code, message: 'x', requestId: 'r1' };
      const fetch = async () => Response.json({ error }, { status, headers });
      return createApiClient({ baseUrl: '/api/v1', fetch, onSignedOut });
    };
    await expect(answer(401, 'invalid_credentials').session()).rejects.toThrow();
    expect(onSignedOut).not.toHaveBeenCalled();
    await expect(answer(401, 'not_signed_in').session()).rejects.toThrow();
    expect(onSignedOut).toHaveBeenCalledOnce();
    await expect(
      answer(429, 'too_many_attempts', { 'retry-after': '90' }).session(),
    ).rejects.toMatchObject({ retryAfterSeconds: 90 });
  });
});
