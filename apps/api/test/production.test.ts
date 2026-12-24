/** What the review before production found, the administration page and deleting an account. */
import { randomBytes, randomUUID } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import {
  adminAccountsSchema,
  adminEventsSchema,
  adminOverviewSchema,
  emergencySchema,
  LAST_BACKUP,
  sessionSchema,
  twoFactorSetupSchema,
} from '@vaultx/validation';
import { totpCode } from '@vaultx/crypto/server';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { CleanupService } from '../src/account/cleanup.service.js';
import { removeAccount } from '../src/account/remove-account.js';
import { listAdmins, setAdmin } from '../src/admin/roles.js';
import { FAILED_LOGIN_MS } from '../src/auth/auth.service.js';
import { EmergencyService } from '../src/emergency/emergency.service.js';
import { FileStore } from '../src/files/file-store.js';
import { RedisService } from '../src/infrastructure/redis.service.js';
import { SharesService } from '../src/shares/shares.service.js';
import { VaultService } from '../src/vault/vault.service.js';
import { type Api, codeOf, random, startApi } from './harness.js';

let api: Api;
beforeAll(async () => {
  api = await startApi({ RATE_LIMIT_PER_MINUTE: '1000', VAULT_QUOTA_MB: '1' });
});
afterAll(async () => {
  // Events of deleted accounts have no user any more.
  const addresses = accounts.map(({ browser }) => browser.ip);
  await api.db.auditLog.deleteMany({ where: { ipAddress: { in: addresses } } });
  await api.stop();
});
afterEach(() => vi.restoreAllMocks());

type Account = Awaited<ReturnType<Api['register']>>;
const accounts: Account[] = [];
async function register() {
  const account = await api.register();
  accounts.push(account);
  return account;
}
const envelope = (length: number) =>
  Buffer.concat([Buffer.from([1, 1]), randomBytes(length - 2)]).toString('base64url');
const item = (length = 150, extra: object = {}) => ({
  op: 'put-item',
  id: randomUUID(),
  expectedRevision: 0,
  ciphertext: envelope(length),
  folderId: null,
  tagIds: [],
  ...extra,
});
const send = ({ browser }: Account, ...changes: object[]) =>
  browser.post('/vault/changes', { keyVersion: 1, changes });
const onDisk = async () =>
  (await readdir(api.filesDir, { recursive: true })).filter((name) => /[0-9a-f-]{36}$/.test(name));

async function announce(account: Account, size: number) {
  const entry = item();
  expect((await send(account, entry)).status).toBe(200);
  const id = randomUUID();
  const file = { id, itemId: entry.id, keyVersion: 1, metadata: envelope(300) };
  const rest = { wrappedFileKey: random(126), size };
  expect((await account.browser.post('/vault/attachments', { ...file, ...rest })).status).toBe(204);
  return `/vault/attachments/${id}`;
}
const newShare = () => ({
  id: randomUUID(),
  accessToken: random(32),
  payload: envelope(300),
  info: envelope(300),
  keyVersion: 1,
  oneTime: false,
  hours: 24,
  password: null,
});

async function withTwoFactor(account: Account) {
  const { browser, proof } = account;
  const setup = await browser.post('/account/two-factor/setup', proof);
  const text = twoFactorSetupSchema.parse(setup.body).secret;
  const bits = [...text]
    .map((c) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0'))
    .join('');
  const secret = Uint8Array.from(bits.match(/.{8}/g) ?? [], (byte) => parseInt(byte, 2));
  const code = totpCode(secret, Math.floor(Date.now() / 30_000));
  expect((await browser.post('/account/two-factor/enable', { code })).status).toBe(200);
}
async function administrator() {
  const account = await register();
  await withTwoFactor(account);
  expect(await setAdmin(api.db, account.email.toUpperCase(), true)).toBe(true);
  return account;
}

describe('one account cannot fill the server', () => {
  it('leaves no file behind when an upload is deleted while a part is written', async () => {
    const account = await register();
    const path = await announce(account, 1000);
    const before = (await onDisk()).length;
    const store = api.app.get(FileStore);
    const write = store.write.bind(store);
    let started: () => void = () => undefined;
    let go: () => void = () => undefined;
    const isWriting = new Promise<void>((resolve) => (started = resolve));
    const mayGo = new Promise<void>((resolve) => (go = resolve));
    vi.spyOn(store, 'write').mockImplementation(async (...args) => {
      started();
      await mayGo;
      await write(...args);
    });
    const upload = account.browser.send('PUT', `${path}/segments/0`, randomBytes(1000));
    await isWriting;
    const removal = account.browser.send('DELETE', path);
    // Long enough for a deletion that does not wait.
    await new Promise((resolve) => setTimeout(resolve, 300));
    go();
    expect((await upload).status).toBe(204);
    expect((await removal).status).toBe(204);
    expect((await onDisk()).length).toBe(before);
  });

  it('limits the size of all records together, and lets the owner make space', async () => {
    const account = await register();
    const large = Array.from({ length: 4 }, () => item(250_000));
    for (const entry of large) expect((await send(account, entry)).status).toBe(200);
    const refused = await send(account, item(250_000));
    expect([refused.status, codeOf(refused)]).toEqual([409, 'vault_full']);
    // Old passwords count as well.
    const history = { id: randomUUID(), ciphertext: envelope(250_000) };
    expect(codeOf(await send(account, item(150, { history })))).toBe('vault_full');
    const { id } = large[0] as { id: string };
    expect((await send(account, { op: 'trash-item', id, expectedRevision: 1 })).status).toBe(200);
    const purge = { op: 'purge-item', id, expectedRevision: 5 };
    expect((await send(account, purge)).status).toBe(200);
    expect((await send(account, item(250_000))).status).toBe(200);
  });

  it('counts ended shares', async () => {
    const account = await register();
    expect((await account.browser.post('/shares', newShare())).status).toBe(204);
    const row = await api.db.share.findFirstOrThrow({
      where: { ownerId: account.session.user.id },
    });
    const old = { ...row, revokedAt: new Date() };
    await api.db.share.createMany({
      data: Array.from({ length: 999 }, () => ({
        ...old,
        id: randomUUID(),
        accessTokenHash: new Uint8Array(randomBytes(32)),
      })),
    });
    expect(codeOf(await account.browser.post('/shares', newShare()))).toBe('vault_full');
  });
});

describe('cleanup', () => {
  it('goes on when a step fails, and names the step in the log', async () => {
    const fail = () => Promise.reject(new Error('disk hunter2'));
    vi.spyOn(api.app.get(VaultService), 'purgeExpired').mockImplementation(fail);
    const emergency = vi.spyOn(api.app.get(EmergencyService), 'releaseDue');
    const shares = vi.spyOn(api.app.get(SharesService), 'clean');
    await api.app.get(CleanupService).run();
    expect(emergency).toHaveBeenCalled();
    expect(shares).toHaveBeenCalled();
    expect(api.logs.join('')).toContain('"step":"trash"');
    expect(api.logs.join('')).not.toContain('hunter2');
  });
});

describe('sign-in', () => {
  it('does not show by its time whether an account exists', async () => {
    const { email } = await register();
    for (const address of [email, api.newEmail()]) {
      const start = performance.now();
      const body = { email: address, authenticationKey: random(32) };
      const reply = await new api.Browser().post('/auth/login', body);
      expect(codeOf(reply)).toBe('invalid_credentials');
      expect(performance.now() - start).toBeGreaterThanOrEqual(FAILED_LOGIN_MS - 5);
    }
  });
});

describe('deleting an account', () => {
  it('needs the password, also with a stolen session', async () => {
    const { browser } = await register();
    const guess = { authenticationKey: random(32) };
    expect(codeOf(await browser.post('/account/delete', guess))).toBe('invalid_credentials');
    expect((await browser.get('/auth/session')).status).toBe(200);
  });

  it('needs the second factor if there is one', async () => {
    const account = await register();
    await withTwoFactor(account);
    const reply = await account.browser.post('/account/delete', account.proof);
    expect(codeOf(reply)).toBe('second_factor_required');
  });

  it('removes everything of this user and nothing of others', async () => {
    const [account, other] = [await register(), await register()];
    const userId = account.session.user.id;
    const before = (await onDisk()).length;
    const path = await announce(account, 1000);
    await account.browser.send('PUT', `${path}/segments/0`, randomBytes(1000));
    expect((await onDisk()).length).toBe(before + 1);
    const share = newShare();
    await account.browser.post('/shares', share);
    await send(other, item());
    // The other one relies on this account in an emergency.
    const publicKey = random(32);
    const key = { ...account.proof, publicKey, sealedPrivateKey: random(126), keyVersion: 1 };
    await account.browser.send('PUT', '/emergency/key', key);
    const contact = {
      ...other.proof,
      id: randomUUID(),
      contactUserId: userId,
      publicKey,
      wrappedVaultKey: random(81),
      contact: envelope(300),
      keyVersion: 1,
      waitingDays: 7,
    };
    expect((await other.browser.post('/emergency/contacts', contact)).status).toBe(204);

    const thief = account.browser.clone();
    expect((await account.browser.post('/account/delete', account.proof)).status).toBe(204);
    expect(account.browser.cookies.has('vaultx_session')).toBe(false);
    expect((await thief.get('/auth/session')).status).toBe(401);
    expect((await onDisk()).length).toBe(before);
    expect(await api.db.user.count({ where: { id: userId } })).toBe(0);
    expect(await api.db.vault.count({ where: { ownerId: userId } })).toBe(0);
    expect(await api.db.share.count({ where: { id: share.id } })).toBe(0);
    const { accessToken } = share;
    const look = await other.browser.post(`/shares/${share.id}/look`, { accessToken });
    expect(codeOf(look)).toBe('share_unavailable');
    expect((await other.browser.get('/vault/changes?since=0')).text).toContain('ciphertext');
    const { contacts } = emergencySchema.parse((await other.browser.get('/emergency')).body);
    expect(contacts).toEqual([]);
    await api.mailTo(other.email, /one emergency contact less/);
    await api.mailTo(account.email, /was deleted/);
  });
});

describe('deleting an account from the command line', () => {
  it('works without the password, for an owner who forgot it, and removes the files', async () => {
    const account = await register();
    const userId = account.session.user.id;
    const before = (await onDisk()).length;
    const path = await announce(account, 1000);
    await account.browser.send('PUT', `${path}/segments/0`, randomBytes(1000));
    await removeAccount(api.db, api.app.get(FileStore), userId, '');
    expect(await api.db.user.count({ where: { id: userId } })).toBe(0);
    expect((await onDisk()).length).toBe(before);
    expect((await account.browser.get('/auth/session')).status).toBe(401);
  });
});

describe('administration', () => {
  const PATHS = ['/admin/overview', '/admin/accounts', '/admin/events'];

  it('is closed for users, for administrators without a second factor and for strangers', async () => {
    const account = await register();
    const statuses = async () => {
      const replies = await Promise.all(PATHS.map((path) => account.browser.get(path)));
      return replies.map(({ status }) => status);
    };
    expect(await statuses()).toEqual([403, 403, 403]);
    await setAdmin(api.db, account.email, true);
    expect(await statuses()).toEqual([403, 403, 403]);
    await withTwoFactor(account);
    expect(await statuses()).toEqual([200, 200, 200]);
    expect(await setAdmin(api.db, account.email, false)).toBe(true);
    expect(await statuses()).toEqual([403, 403, 403]);
    expect((await new api.Browser().get('/admin/overview')).status).toBe(401);
  });

  it('is closed for the browser extension', async () => {
    const { email, proof } = await register();
    const extension = new api.Browser();
    extension.origin = api.env.EXTENSION_IDS[0] ?? '';
    const login = await extension.post('/auth/extension/login', { email, ...proof });
    expect(login.status).toBe(200);
    extension.bearer = (login.body as { sessionToken: string }).sessionToken;
    await setAdmin(api.db, email, true);
    await api.db.twoFactorConfiguration.create({
      data: {
        userId: (login.body as { session: { user: { id: string } } }).session.user.id,
        totpSecretCiphertext: new Uint8Array(32),
        serverKeyVersion: 1,
        enabledAt: new Date(),
      },
    });
    expect((await extension.get('/vault/changes?since=0')).status).toBe(200);
    for (const path of PATHS) expect((await extension.get(path)).status).toBe(403);
  });

  it('shows the state of the server without secrets', async () => {
    const { browser } = await administrator();
    const at = '2026-12-01T03:00:00.000Z';
    const backup = { value: { at, bytes: 1234 }, updatedAt: new Date() };
    const before = await api.db.serverConfiguration.findUnique({ where: { key: LAST_BACKUP } });
    await api.db.serverConfiguration.upsert({
      where: { key: LAST_BACKUP },
      create: { key: LAST_BACKUP, ...backup },
      update: backup,
    });
    await api.app.get(RedisService).noteRefusal('test-limit');
    const reply = await browser.get('/admin/overview');
    if (before) {
      const value = before.value as object;
      await api.db.serverConfiguration.update({ where: { key: LAST_BACKUP }, data: { value } });
    } else await api.db.serverConfiguration.delete({ where: { key: LAST_BACKUP } });

    const overview = adminOverviewSchema.parse(reply.body);
    expect(overview.database.status).toBe('up');
    expect(overview.database.bytes).toBeGreaterThan(0);
    expect(overview.files.diskFreeBytes).toBeGreaterThan(0);
    expect(overview.accounts.withTwoFactor).toBeGreaterThan(0);
    expect(overview.settings.vaultStorage).toBe('test');
    expect(overview.events.map(({ event }) => event)).toContain('account.created');
    expect(overview.refused?.find(({ limit }) => limit === 'test-limit')?.count).toBeGreaterThan(0);
    expect(overview.lastBackup).toEqual({ at, bytes: 1234 });
    const { DATABASE_URL, REDIS_URL, AUTH_SECRET, TOTP_ENCRYPTION_KEY } = api.env;
    for (const secret of [
      new URL(DATABASE_URL).password,
      new URL(REDIS_URL).password,
      Buffer.from(AUTH_SECRET).toString('hex'),
      Buffer.from(TOTP_ENCRYPTION_KEY).toString('hex'),
    ]) {
      expect(reply.text).not.toContain(secret);
    }
  });

  it('lists accounts and events without anything from a vault, and notes who looked', async () => {
    const [admin, user] = [await administrator(), await register()];
    const secret = item();
    await send(user, secret);
    const accounts = await admin.browser.get('/admin/accounts');
    const list = adminAccountsSchema.parse(accounts.body).accounts;
    const row = list.find(({ id }) => id === user.session.user.id);
    expect(row).toMatchObject({ email: user.email, items: 1, fileBytes: 0, isAdmin: false });
    const events = await admin.browser.get('/admin/events');
    adminEventsSchema.parse(events.body);
    for (const { text } of [accounts, events]) {
      expect(text).not.toContain(secret.ciphertext);
      expect(text).not.toContain(user.session.vault.wrappedVaultKey);
      expect(text).not.toContain(user.session.kdfSalt);
    }
    const activity = (await admin.browser.get('/account/activity')).text;
    expect(activity).toContain('admin.accounts_viewed');
    expect(activity).toContain('admin.events_viewed');
    expect(activity).toContain('admin.granted');
  });

  it('goes through all accounts page by page', async () => {
    const admin = await administrator();
    const ids: string[] = [];
    let next: string | null = null;
    do {
      const reply = await admin.browser.get(`/admin/accounts${next ? `?after=${next}` : ''}`);
      const page = adminAccountsSchema.parse(reply.body);
      ids.push(...page.accounts.map(({ id }) => id));
      next = page.next;
    } while (next);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain(admin.session.user.id);
  });

  it('offers no way to change something, to open a vault or to get the role', async () => {
    const { browser, session } = await administrator();
    const { id } = session.user;
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      for (const path of [...PATHS, `/admin/accounts/${id}`]) {
        expect((await browser.send(method, path, {})).status).toBe(404);
      }
    }
    for (const path of [`/admin/accounts/${id}`, `/admin/vaults/${id}`, '/admin/vault/changes']) {
      expect((await browser.get(path)).status).toBe(404);
    }
    const user = await register();
    const reply = await user.browser.send('PATCH', '/account/settings', { role: 'ADMIN' });
    expect(reply.status).toBe(400);
    const own = sessionSchema.parse((await user.browser.get('/auth/session')).body);
    expect(own.isAdmin).toBe(false);
  });

  it('gives the role to existing accounts only', async () => {
    const { email } = await register();
    expect(await setAdmin(api.db, 'nobody@test.invalid', true)).toBe(false);
    expect(await setAdmin(api.db, email, false)).toBe(false);
    expect(await setAdmin(api.db, email, true)).toBe(true);
    expect((await listAdmins(api.db)).map((user) => user.email)).toContain(email);
  });
});
