import { randomUUID } from 'node:crypto';
import { createKdfSalt, createVaultKey, KDF_PROFILES, unwrapVaultKey } from '@vaultx/crypto';
import { deriveKeysFromPassword } from '@vaultx/crypto/password';
import {
  type Credentials,
  kdfParametersSchema,
  registrationEmailSchema,
  sessionSchema,
} from '@vaultx/validation';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SESSION_IDLE_MS } from '../src/auth/session.service.js';
import { RedisService } from '../src/infrastructure/redis.service.js';
import { type Api, codeOf, random, randomCredentials, startApi } from './harness.js';

let api: Api;
beforeAll(async () => {
  api = await startApi();
});
afterAll(() => api.stop());

const toText = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64url');
const toBytes = (text: string) => new Uint8Array(Buffer.from(text, 'base64url'));

describe('the whole protocol', () => {
  it('registers, signs in elsewhere and opens the vault key, without the server knowing it', async () => {
    const password = 'correct horse battery staple 42';
    const userId = randomUUID();
    const vaultId = randomUUID();
    const browser = new api.Browser();
    const email = api.newEmail();
    const salt = createKdfSalt();
    const keys = await deriveKeysFromPassword(password, salt, KDF_PROFILES.standard);
    const id = { userId, vaultId, keyVersion: 1 };
    const { wrappedVaultKey } = await createVaultKey(keys.wrappingKey, id);
    const credentials: Credentials = {
      kdf: { ...KDF_PROFILES.standard },
      kdfSalt: toText(salt),
      authenticationKey: toText(keys.authenticationKey),
      wrappedVaultKey: toText(wrappedVaultKey),
    };
    const token = await api.linkToken(browser, email);
    const registered = await browser.post('/auth/register/finish', {
      token,
      userId,
      vaultId,
      credentials,
    });
    expect(registered.status).toBe(201);

    const other = new api.Browser();
    const parameters = kdfParametersSchema.parse(
      (await other.post('/auth/parameters', { email: ` ${email.toUpperCase()} ` })).body,
    );
    const again = await deriveKeysFromPassword(password, toBytes(parameters.kdfSalt), {
      ...parameters.kdf,
    });
    const reply = await other.post('/auth/login', {
      email,
      authenticationKey: toText(again.authenticationKey),
    });
    const { user, vault } = sessionSchema.parse(reply.body);
    const opened = await unwrapVaultKey(
      again.wrappingKey,
      { userId: user.id, vaultId: vault.id, keyVersion: vault.keyVersion },
      toBytes(vault.wrappedVaultKey),
    );
    expect(opened.vaultId).toBe(vaultId);

    // What the server keeps: no authentication key, no token.
    const stored = await api.db.userCredential.findUniqueOrThrow({ where: { userId } });
    expect(stored.authVerifier).toMatch(/^\$argon2id\$/);
    const everything = JSON.stringify([
      stored,
      await api.db.userSession.findMany({ where: { userId } }),
      await api.db.auditLog.findMany({ where: { userId } }),
    ]);
    for (const secret of [password, credentials.authenticationKey, ...other.cookies.values()]) {
      expect(everything).not.toContain(secret);
      expect(api.logs.join('')).not.toContain(secret);
    }
    expect(api.logs.join('')).not.toContain(email);
    expect(api.logs.join('')).not.toContain(token);
  });
});

describe('registration', () => {
  it('answers the same for a new and an existing address, and tells only the owner', async () => {
    const { email } = await api.register();
    const browser = new api.Browser();
    const known = await browser.post('/auth/register/start', { email });
    const unknown = await browser.post('/auth/register/start', { email: api.newEmail() });
    expect([known.status, known.text]).toEqual([unknown.status, unknown.text]);
    const mail = await api.mailTo(email, /already/);
    expect(mail.text).not.toContain('token=');
  });

  it('uses a link once, and a new link replaces the old one', async () => {
    const browser = new api.Browser();
    const email = api.newEmail();
    const first = await api.linkToken(browser, email);
    api.mails.length = 0;
    const token = await api.linkToken(browser, email);
    expect(codeOf(await browser.post('/auth/register/check', { token: first }))).toBe(
      'link_invalid',
    );
    const checked = await browser.post('/auth/register/check', { token });
    expect(registrationEmailSchema.parse(checked.body).email).toBe(email);
    const request = () => ({
      token,
      userId: randomUUID(),
      vaultId: randomUUID(),
      credentials: randomCredentials(),
    });
    const replies = await Promise.all([
      browser.post('/auth/register/finish', request()),
      browser.post('/auth/register/finish', request()),
    ]);
    expect(replies.map(({ status }) => status).sort()).toEqual([201, 400]);
  });

  it('refuses an expired link', async () => {
    const browser = new api.Browser();
    const email = api.newEmail();
    const token = await api.linkToken(browser, email);
    await api.db.emailVerification.update({ where: { email }, data: { expiresAt: new Date(0) } });
    const request = {
      token,
      userId: randomUUID(),
      vaultId: randomUUID(),
      credentials: randomCredentials(),
    };
    expect(codeOf(await browser.post('/auth/register/finish', request))).toBe('link_invalid');
  });

  it('refuses a user id that exists, weak parameters and unknown fields', async () => {
    const { session } = await api.register();
    const browser = new api.Browser();
    const token = await api.linkToken(browser, api.newEmail());
    const good = {
      token,
      userId: randomUUID(),
      vaultId: randomUUID(),
      credentials: randomCredentials(),
    };
    const weak = { ...good.credentials.kdf, memoryKiB: 19_456 };
    for (const bad of [
      { ...good, userId: session.user.id },
      { ...good, vaultId: session.vault.id },
      { ...good, credentials: { ...good.credentials, kdf: weak } },
      { ...good, credentials: { ...good.credentials, kdfSalt: random(15) } },
      { ...good, masterPassword: 'never' },
    ]) {
      expect((await browser.post('/auth/register/finish', bad)).status).toBe(400);
    }
    // None of the attempts used the link up.
    expect((await browser.post('/auth/register/finish', good)).status).toBe(201);
  });
});

describe('sign-in', () => {
  it('gives an unknown address a stable salt, and the same refusal as a wrong password', async () => {
    const { email } = await api.register();
    const browser = new api.Browser();
    const nobody = api.newEmail();
    const ask = async () =>
      kdfParametersSchema.parse((await browser.post('/auth/parameters', { email: nobody })).body);
    expect(await ask()).toEqual(await ask());
    const wrong = await browser.post('/auth/login', { email, authenticationKey: random(32) });
    const unknown = await browser.post('/auth/login', {
      email: nobody,
      authenticationKey: random(32),
    });
    expect([wrong.status, codeOf(wrong)]).toEqual([401, 'invalid_credentials']);
    expect([unknown.status, codeOf(unknown)]).toEqual([401, 'invalid_credentials']);
  });

  it('blocks guessing for one account from many addresses, but not the known device', async () => {
    const { email, proof, browser: owner } = await api.register();
    const statuses: number[] = [];
    for (let attempt = 0; attempt < 11; attempt += 1) {
      const stranger = new api.Browser();
      const reply = await stranger.post('/auth/login', { email, authenticationKey: random(32) });
      statuses.push(reply.status);
      if (reply.status === 429) expect(Number(reply.headers.get('retry-after'))).toBeGreaterThan(0);
    }
    expect(statuses).toEqual([...Array<number>(10).fill(401), 429]);
    // Even the right password is refused from a new device while blocked.
    expect((await new api.Browser().post('/auth/login', { email, ...proof })).status).toBe(429);
    expect((await owner.post('/auth/login', { email, ...proof })).status).toBe(200);
  });

  it('blocks guessing for many accounts from one network', async () => {
    const browser = new api.Browser();
    const network = browser.ip.replace(/::1$/, '');
    const statuses: number[] = [];
    for (let attempt = 0; attempt < 31; attempt += 1) {
      browser.ip = `${network}::${attempt.toString(16)}`;
      const guess = { email: api.newEmail(), authenticationKey: random(32) };
      statuses.push((await browser.post('/auth/login', guess)).status);
    }
    expect(statuses.filter((status) => status === 401)).toHaveLength(30);
    expect(statuses.at(-1)).toBe(429);
  });

  it('refuses to sign in while the attempt cannot be counted', async () => {
    const { email, proof } = await api.register();
    const redis = api.app.get(RedisService);
    const count = redis.count.bind(redis);
    redis.count = () => Promise.reject(new Error('down'));
    try {
      const reply = await new api.Browser().post('/auth/login', { email, ...proof });
      expect(reply.status).toBe(503);
    } finally {
      redis.count = count;
    }
  });

  it('refuses a suspended account, also for an open session', async () => {
    const { browser, email, proof, session } = await api.register();
    await api.db.user.update({ where: { id: session.user.id }, data: { status: 'SUSPENDED' } });
    expect((await browser.get('/auth/session')).status).toBe(401);
    const reply = await new api.Browser().post('/auth/login', { email, ...proof });
    expect(codeOf(reply)).toBe('invalid_credentials');
  });

  it('writes to the owner about a new device only', async () => {
    const { browser, email, proof } = await api.register();
    await browser.post('/auth/login', { email, ...proof });
    expect(api.mails.some(({ to, subject }) => to === email && /New sign-in/.test(subject))).toBe(
      false,
    );
    await new api.Browser().post('/auth/login', { email, ...proof });
    expect((await api.mailTo(email, /New sign-in/)).text).toContain('Chrome on Windows');
  });
});

describe('sessions', () => {
  it('needs a session for every account route', async () => {
    const browser = new api.Browser();
    const id = randomUUID();
    const routes: [string, string][] = [
      ['GET', '/auth/session'],
      ['POST', '/auth/logout'],
      ['POST', '/account/password'],
      ['PATCH', '/account/settings'],
      ['POST', '/account/two-factor/setup'],
      ['POST', '/account/two-factor/enable'],
      ['POST', '/account/two-factor/disable'],
      ['POST', '/account/two-factor/recovery-codes'],
      ['PUT', '/account/recovery-key'],
      ['POST', '/account/recovery-key/remove'],
      ['GET', '/account/devices'],
      ['PATCH', `/account/devices/${id}`],
      ['DELETE', `/account/devices/${id}`],
      ['DELETE', `/account/sessions/${id}`],
      ['POST', '/account/sessions/end-others'],
      ['GET', '/account/activity'],
    ];
    for (const [method, path] of routes) {
      const reply = await browser.send(method, path, method === 'GET' ? undefined : {});
      expect([path, reply.status]).toEqual([path, 401]);
    }
    browser.cookies.set('vaultx_session', random(32));
    expect((await browser.get('/auth/session')).status).toBe(401);
  });

  it('gives a new token at each sign-in and ends the old one', async () => {
    const { browser, email, proof } = await api.register();
    const old = browser.clone();
    await browser.post('/auth/login', { email, ...proof });
    expect(browser.cookies.get('vaultx_session')).not.toBe(old.cookies.get('vaultx_session'));
    expect((await browser.get('/auth/session')).status).toBe(200);
    expect((await old.get('/auth/session')).status).toBe(401);
  });

  it('ends on the server at sign-out, not only in the browser', async () => {
    const { browser } = await api.register();
    const thief = browser.clone();
    expect((await browser.post('/auth/logout')).status).toBe(204);
    expect(browser.cookies.has('vaultx_session')).toBe(false);
    expect((await thief.get('/auth/session')).status).toBe(401);
  });

  it.each([
    ['at its end', { expiresAt: new Date(Date.now() - 1000) }],
    ['when idle', { lastUsedAt: new Date(Date.now() - SESSION_IDLE_MS - 1000) }],
    ['after a password change', { credentialVersion: 0 }],
  ])('expires %s', async (_name, data) => {
    const { browser, session } = await api.register();
    await api.db.userSession.update({ where: { id: session.sessionId }, data });
    expect(codeOf(await browser.get('/auth/session'))).toBe('not_signed_in');
  });

  it('refuses changes from another origin, or without one', async () => {
    const { browser } = await api.register();
    for (const origin of ['https://evil.example', 'null', 'http://127.0.0.1:3101', null]) {
      browser.origin = origin;
      expect((await browser.post('/auth/logout')).status).toBe(403);
    }
    browser.origin = api.env.WEB_ORIGIN;
    expect((await browser.get('/auth/session')).status).toBe(200);
  });

  it('forbids caching of answers', async () => {
    const { browser } = await api.register();
    expect((await browser.get('/auth/session')).headers.get('cache-control')).toBe('no-store');
  });
});

describe('with HTTPS', () => {
  it('sends host-only, secure, strict cookies that scripts cannot read', async () => {
    const secure = await startApi({ WEB_ORIGIN: 'https://vault.test' });
    try {
      const { browser } = await secure.register();
      const cookies = browser.replies.at(-1)?.headers.getSetCookie() ?? [];
      expect(cookies).toHaveLength(2);
      for (const cookie of cookies) {
        expect(cookie).toMatch(/^__Host-vaultx_(session|device)=/);
        for (const attribute of ['HttpOnly', 'Secure', 'SameSite=Strict', 'Path=/']) {
          expect(cookie).toContain(attribute);
        }
        expect(cookie).not.toContain('Domain');
      }
    } finally {
      await secure.stop();
    }
  });
});
