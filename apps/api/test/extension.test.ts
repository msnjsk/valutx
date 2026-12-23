import { EXTENSION_ID } from '@vaultx/shared-types';
import { devicesSchema, extensionLoginSchema } from '@vaultx/validation';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Api, codeOf, random, startApi } from './harness.js';

let api: Api;
beforeAll(async () => {
  api = await startApi();
});
afterAll(() => api.stop());

type Account = Awaited<ReturnType<Api['register']>>;
function extension(origin: string | null = `chrome-extension://${EXTENSION_ID}`) {
  const client = new api.Browser();
  client.origin = origin;
  return client;
}
async function signIn({ email, proof }: Account, extra: Record<string, unknown> = {}) {
  const client = extension();
  const reply = await client.post('/auth/extension/login', { email, ...proof, ...extra });
  const login = extensionLoginSchema.parse(reply.body);
  client.bearer = login.sessionToken;
  return { client, login, reply };
}

describe('sign-in of the extension', () => {
  it('gives tokens in the body, sets no cookie and is a device of its own', async () => {
    const account = await api.register();
    const { client, reply, login } = await signIn(account);
    expect(reply.status).toBe(200);
    expect(reply.headers.getSetCookie()).toEqual([]);
    expect((await client.get('/auth/session')).status).toBe(200);
    // The web app stays signed in beside it.
    const { devices } = devicesSchema.parse((await account.browser.get('/account/devices')).body);
    expect(devices.map(({ type }) => type).sort()).toEqual(['BROWSER_EXTENSION', 'WEB']);
    expect(devices.find(({ type }) => type !== 'WEB')?.name).toBe('Chrome extension on Windows');
    // No secret of the session in the log.
    expect(api.logs.join('')).not.toContain(login.sessionToken);
    expect(api.logs.join('')).not.toContain(login.deviceToken ?? 'missing');
  });

  it('recognises the device again, and not with the token of a web browser', async () => {
    const account = await api.register();
    const { login, client } = await signIn(account);
    const again = await signIn(account, { deviceToken: login.deviceToken });
    expect(again.login.session.deviceId).toBe(login.session.deviceId);
    expect(again.login.deviceToken).toBeUndefined();
    // One session for each device: the former one has ended.
    expect(codeOf(await client.get('/auth/session'))).toBe('not_signed_in');
    const web = account.browser.cookies.get('vaultx_device');
    const mixed = await signIn(account, { deviceToken: web });
    expect(mixed.login.session.deviceId).not.toBe(account.session.deviceId);
  });

  it('is refused for pages, unknown extensions and clients without an origin', async () => {
    const { email, proof } = await api.register();
    const origins = [api.env.WEB_ORIGIN, `chrome-extension://${'a'.repeat(32)}`, 'null', null];
    for (const origin of origins) {
      const reply = await extension(origin).post('/auth/extension/login', { email, ...proof });
      expect(reply.status).toBe(403);
    }
  });

  it('refuses a wrong key', async () => {
    const { email } = await api.register();
    const body = { email, authenticationKey: random(32) };
    expect(codeOf(await extension().post('/auth/extension/login', body))).toBe(
      'invalid_credentials',
    );
  });
});

describe('what the extension may do', () => {
  it('reads and changes the vault, and nothing of the account', async () => {
    const account = await api.register();
    const { client } = await signIn(account);
    expect((await client.get('/vault/changes?since=0')).status).toBe(200);
    // Reaches the check of the content.
    expect((await client.post('/vault/changes', {})).status).toBe(400);
    const id = account.session.deviceId;
    const attempts: [string, string][] = [
      ['GET', '/account/devices'],
      ['GET', '/account/activity'],
      ['DELETE', `/account/devices/${id}`],
      ['PATCH', '/account/settings'],
      ['POST', '/account/password'],
      ['POST', '/account/two-factor/disable'],
      ['PUT', '/account/recovery-key'],
      ['POST', '/account/sessions/end-others'],
      ['POST', '/breaches/ranges'],
      ['DELETE', `/vault/items/${id}/history`],
      ['POST', '/auth/login'],
      ['POST', '/auth/register/start'],
    ];
    for (const [method, path] of attempts) {
      expect([
        path,
        (await client.send(method, path, method === 'GET' ? undefined : {})).status,
      ]).toEqual([path, 403]);
    }
  });

  it('stays limited without an origin, which browsers leave out when reading', async () => {
    const account = await api.register();
    const { client } = await signIn(account);
    for (const origin of [null, api.env.WEB_ORIGIN]) {
      client.origin = origin;
      expect((await client.get('/vault/changes')).status).toBe(200);
      expect((await client.get('/account/devices')).status).toBe(403);
      expect((await client.get('/account/activity')).status).toBe(403);
    }
  });

  it('a token and a cookie cannot take the place of each other', async () => {
    const account = await api.register();
    const { client, login } = await signIn(account);
    const cookie = account.browser.cookies.get('vaultx_session') ?? '';
    client.bearer = cookie;
    expect(codeOf(await client.get('/auth/session'))).toBe('not_signed_in');
    const web = new api.Browser();
    web.cookies.set('vaultx_session', login.sessionToken);
    expect(codeOf(await web.get('/auth/session'))).toBe('not_signed_in');
    // Cookies that a browser adds to a request of the extension do not count.
    const both = extension();
    both.cookies.set('vaultx_session', cookie);
    expect(codeOf(await both.get('/auth/session'))).toBe('not_signed_in');
  });

  it('ends with sign-out, and at once when the device is revoked', async () => {
    const account = await api.register();
    const first = await signIn(account);
    expect((await first.client.post('/auth/logout')).status).toBe(204);
    expect(codeOf(await first.client.get('/vault/changes'))).toBe('not_signed_in');
    const second = await signIn(account);
    const path = `/account/devices/${second.login.session.deviceId}`;
    expect((await account.browser.send('DELETE', path)).status).toBe(204);
    expect(codeOf(await second.client.get('/vault/changes'))).toBe('not_signed_in');
    const known = await signIn(account, { deviceToken: second.login.deviceToken });
    expect(known.login.session.deviceId).not.toBe(second.login.session.deviceId);
  });
});
