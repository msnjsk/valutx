import { randomBytes, randomUUID } from 'node:crypto';
import {
  notificationsSchema,
  sharePayloadSchema,
  sharesSchema,
  shareStateSchema,
} from '@vaultx/validation';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { networkPrefix, SharesService } from '../src/shares/shares.service.js';
import { type Api, codeOf, random, startApi } from './harness.js';

const DAY = 24 * 60 * 60 * 1000;
let api: Api;
beforeAll(async () => {
  api = await startApi({ RATE_LIMIT_PER_MINUTE: '1000' });
});
afterAll(() => api.stop());

type Account = Awaited<ReturnType<Api['register']>>;
type Browser = Account['browser'];
const envelope = (length: number) =>
  Buffer.concat([Buffer.from([1, 1]), randomBytes(length - 2)]).toString('base64url');
const newShare = (extra: object = {}) => ({
  id: randomUUID(),
  accessToken: random(32),
  payload: envelope(500),
  info: envelope(200),
  keyVersion: 1,
  oneTime: false,
  hours: 24,
  password: null as { salt: string; authenticationKey: string } | null,
  ...extra,
});
type Share = ReturnType<typeof newShare>;
async function shared(extra: object = {}) {
  const owner = await api.register();
  const share = newShare(extra);
  expect((await owner.browser.post('/shares', share)).status).toBe(204);
  return { owner, share, guest: new api.Browser() };
}
const look = (browser: Browser, { id, accessToken }: Share) =>
  browser.post(`/shares/${id}/look`, { accessToken });
const open = (
  browser: Browser,
  { id, accessToken }: Share,
  passwordAuthenticationKey: string | null = null,
) => browser.post(`/shares/${id}/open`, { accessToken, passwordAuthenticationKey });
const mine = async ({ browser }: Account) =>
  sharesSchema.parse((await browser.get('/shares')).body).shares;

describe('opening a link', () => {
  it('works without an account, and says first what is needed', async () => {
    const { owner, share, guest } = await shared();
    const state = shareStateSchema.parse((await look(guest, share)).body);
    expect(state).toEqual({
      passwordSalt: null,
      oneTime: false,
      expiresAt: expect.any(String) as string,
    });
    expect((await mine(owner))[0]?.accesses).toEqual([]);
    const reply = await open(guest, share);
    expect(sharePayloadSchema.parse(reply.body).payload).toBe(share.payload);
    expect(reply.headers.get('cache-control')).toContain('no-store');
    expect((await open(guest, share)).status).toBe(200);
    const [own] = await mine(owner);
    expect(own).toMatchObject({ id: share.id, info: share.info, status: 'active' });
    expect(own?.accesses.map(({ granted }) => granted)).toEqual([true, true]);
    expect(own?.accesses[0]?.network).toMatch(/::\/48$/);
  });

  it('gives a one-time share exactly once, also to two at the same moment', async () => {
    const { owner, share, guest } = await shared({ oneTime: true });
    await look(guest, share);
    const replies = await Promise.all(Array.from({ length: 6 }, () => open(guest, share)));
    expect(replies.filter(({ status }) => status === 200)).toHaveLength(1);
    const others = replies.filter(({ status }) => status !== 200);
    expect(new Set(others.map(codeOf))).toEqual(new Set(['share_unavailable']));
    expect(codeOf(await look(guest, share))).toBe('share_unavailable');
    const [own] = await mine(owner);
    expect(own).toMatchObject({ status: 'used', oneTime: true });
    const row = await api.db.share.findUniqueOrThrow({ where: { id: share.id } });
    expect(row.payloadCiphertext).toHaveLength(0);
  });

  it('gives the same answer for everything that does not open', async () => {
    const { owner, share, guest } = await shared();
    const wrong = await open(guest, { ...share, accessToken: random(32) });
    const unknown = await open(guest, { ...share, id: randomUUID() });
    await api.db.share.update({
      where: { id: share.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    const expired = await open(guest, share);
    for (const reply of [wrong, unknown, expired]) {
      expect(reply.status).toBe(404);
      expect(codeOf(reply)).toBe('share_unavailable');
    }
    expect((await mine(owner))[0]?.status).toBe('expired');
  });

  it('is limited for each network', async () => {
    const { share, guest } = await shared();
    const replies = [];
    for (let at = 0; at < 61; at += 1) replies.push(await look(guest, share));
    expect(replies.slice(60).map(codeOf)).toEqual(['too_many_attempts']);
    expect((await look(new api.Browser(), share)).status).toBe(200);
  });
});

describe('a password', () => {
  const password = () => ({ salt: random(16), authenticationKey: random(32) });

  it('is needed, and a wrong one does not use the share up', async () => {
    const secret = password();
    const { owner, share, guest } = await shared({ password: secret, oneTime: true });
    const state = shareStateSchema.parse((await look(guest, share)).body);
    expect(state.passwordSalt).toBe(secret.salt);
    expect(codeOf(await open(guest, share))).toBe('share_password_wrong');
    expect(codeOf(await open(guest, share, random(32)))).toBe('share_password_wrong');
    expect((await open(guest, share, secret.authenticationKey)).status).toBe(200);
    const [own] = await mine(owner);
    expect(own?.accesses.map(({ granted }) => granted)).toEqual([true, false, false]);
    const row = await api.db.share.findUniqueOrThrow({ where: { id: share.id } });
    expect(row.passwordVerifier).toMatch(/^\$argon2id\$/);
  });

  it('cannot be guessed from many places, and strangers cannot block it', async () => {
    const secret = password();
    const { share } = await shared({ password: secret });
    for (let at = 0; at < 12; at += 1) {
      await open(new api.Browser(), { ...share, accessToken: random(32) }, random(32));
    }
    const replies = [];
    for (let at = 0; at < 11; at += 1) {
      replies.push(await open(new api.Browser(), share, random(32)));
    }
    expect(replies.map(codeOf)).toEqual([
      ...Array<string>(10).fill('share_password_wrong'),
      'too_many_attempts',
    ]);
    const right = await open(new api.Browser(), share, secret.authenticationKey);
    expect(codeOf(right)).toBe('too_many_attempts');
  });
});

describe('the owner', () => {
  it('can revoke, and the content is gone at once', async () => {
    const { owner, share, guest } = await shared();
    const other = await api.register();
    expect((await other.browser.send('DELETE', `/shares/${share.id}`)).status).toBe(404);
    expect(await mine(other)).toEqual([]);
    expect((await owner.browser.send('DELETE', `/shares/${share.id}`)).status).toBe(204);
    expect(codeOf(await open(guest, share))).toBe('share_unavailable');
    const row = await api.db.share.findUniqueOrThrow({ where: { id: share.id } });
    expect(row.payloadCiphertext).toHaveLength(0);
    expect((await mine(owner))[0]?.status).toBe('revoked');
  });

  it('is told about the first time only, without what or who', async () => {
    const { owner, share, guest } = await shared();
    await open(guest, share);
    await open(guest, share);
    const list = notificationsSchema.parse(
      (await owner.browser.get('/account/notifications')).body,
    );
    expect(list.notifications.filter(({ type }) => type === 'share.opened')).toHaveLength(1);
    const mails = api.mails.filter(({ to, subject }) => to === owner.email && /link/.test(subject));
    expect(mails).toHaveLength(1);
    expect(mails[0]?.text).not.toContain(share.id);
    expect(mails[0]?.text).not.toContain(share.accessToken);
  });

  it('can turn the mail off, but not the entry in the app', async () => {
    const { owner, share, guest } = await shared();
    await owner.browser.send('PATCH', '/account/settings', { shareMailEnabled: false });
    await open(guest, share);
    const mails = api.mails.filter(({ to, subject }) => to === owner.email && /link/.test(subject));
    expect(mails).toHaveLength(0);
    const { text } = await owner.browser.get('/account/notifications');
    expect(text).toContain('share.opened');
  });

  it('cannot take an id twice or use an old key', async () => {
    const { owner, share } = await shared();
    expect(codeOf(await owner.browser.post('/shares', share))).toBe('outdated');
    const old = newShare({ keyVersion: 2 });
    expect(codeOf(await owner.browser.post('/shares', old))).toBe('outdated');
    expect((await new api.Browser().post('/shares', newShare())).status).toBe(401);
  });
});

it('stores and logs nothing that opens a share', async () => {
  const secret = { salt: random(16), authenticationKey: random(32) };
  const { share, guest } = await shared({ password: secret });
  await open(guest, share, secret.authenticationKey);
  const row = await api.db.share.findUniqueOrThrow({ where: { id: share.id } });
  const stored = [row.accessTokenHash, row.passwordSalt, row.infoCiphertext]
    .map((bytes) => Buffer.from(bytes ?? []).toString('base64url'))
    .join(' ');
  const logs = api.logs.join('');
  for (const value of [share.accessToken, secret.authenticationKey]) {
    expect(stored).not.toContain(value);
    expect(row.passwordVerifier).not.toContain(value);
    expect(logs).not.toContain(value);
  }
});

it('empties and later forgets what has ended', async () => {
  const [ended, used, endless] = [
    await shared(),
    await shared({ oneTime: true, hours: null }),
    await shared({ hours: null }),
  ];
  await open(used.guest, used.share);
  const service = api.app.get(SharesService);
  const find = ({ share }: typeof ended) => api.db.share.findUnique({ where: { id: share.id } });
  await service.clean(Date.now() + 2 * DAY);
  expect((await find(ended))?.payloadCiphertext).toHaveLength(0);
  expect((await find(endless))?.payloadCiphertext.length).toBeGreaterThan(0);
  await service.clean(Date.now() + 40 * DAY);
  expect(await find(ended)).toBeNull();
  expect(await find(used)).toBeNull();
  expect((await find(endless))?.payloadCiphertext.length).toBeGreaterThan(0);
});

it('keeps only a part of addresses', () => {
  expect(networkPrefix('203.0.113.77')).toBe('203.0.113.0/24');
  expect(networkPrefix('2001:db8:12:34:56::9')).toBe('2001:db8:12::/48');
  expect(networkPrefix('')).toBeNull();
});
