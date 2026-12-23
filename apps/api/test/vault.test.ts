import { randomUUID } from 'node:crypto';
import {
  allPasswordHistorySchema,
  devicesSchema,
  type VaultChange,
  type VaultPage,
  vaultPageSchema,
  passwordHistorySchema,
  sessionSchema,
} from '@vaultx/validation';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { VaultService } from '../src/vault/vault.service.js';
import { type Api, codeOf, random, startApi } from './harness.js';

let api: Api;
beforeAll(async () => {
  api = await startApi({ RATE_LIMIT_PER_MINUTE: '1000' });
});
afterAll(() => api.stop());

type Account = Awaited<ReturnType<Api['register']>>;
type Browser = Account['browser'];
/** Looks like an envelope to the server, which cannot know more about it. */
const envelope = (length = 150) =>
  Buffer.concat([Buffer.from([1, 1]), Buffer.from(random(length), 'base64url')]).toString(
    'base64url',
  );
const send = (browser: Browser, changes: object[], keyVersion = 1) =>
  browser.post('/vault/changes', { keyVersion, changes });
const read = async (browser: Browser, since = 0): Promise<VaultPage> =>
  vaultPageSchema.parse((await browser.get(`/vault/changes?since=${since}`)).body);
const find = async (browser: Browser, id: string) =>
  (await read(browser)).records.find((record) => record.id === id);

const item = (extra: object = {}) => ({
  op: 'put-item' as const,
  id: randomUUID(),
  expectedRevision: 0,
  ciphertext: envelope(),
  folderId: null as string | null,
  tagIds: [] as string[],
  ...extra,
});
const folder = (parentId: string | null = null, extra: object = {}) => ({
  op: 'put-folder' as const,
  id: randomUUID(),
  expectedRevision: 0,
  ciphertext: envelope(),
  parentId,
  ...extra,
});
const tag = () => ({
  op: 'put-tag' as const,
  id: randomUUID(),
  expectedRevision: 0,
  ciphertext: envelope(),
});
const act = (op: VaultChange['op'], id: string, expectedRevision: number) => ({
  op,
  id,
  expectedRevision,
});

describe('saving', () => {
  it('returns what was stored, in order, from any revision', async () => {
    const { browser } = await api.register();
    const [f, t] = [folder(), tag()];
    const i = item({ folderId: f.id, tagIds: [t.id, t.id] });
    expect((await send(browser, [f, t, i])).body).toEqual({ revision: 3 });
    const page = await read(browser);
    expect(page).toMatchObject({ revision: 3, more: false });
    expect(page.records.map(({ id, revision }) => [id, revision])).toEqual([
      [f.id, 1],
      [t.id, 2],
      [i.id, 3],
    ]);
    expect(page.records[2]).toMatchObject({
      kind: 'item',
      ciphertext: i.ciphertext,
      folderId: f.id,
      tagIds: [t.id],
      trashedAt: null,
    });
    expect((await read(browser, 2)).records.map(({ id }) => id)).toEqual([i.id]);
    expect((await read(browser, 3)).records).toEqual([]);
  });

  it('gives more than one page without a gap', async () => {
    const { browser } = await api.register();
    const all = Array.from({ length: 250 }, () => item());
    for (let start = 0; start < 250; start += 100) {
      expect((await send(browser, all.slice(start, start + 100))).status).toBe(200);
    }
    const first = await read(browser);
    expect(first).toMatchObject({ more: true, revision: 200 });
    const second = await read(browser, first.revision);
    expect(second).toMatchObject({ more: false, revision: 250 });
    const ids = [...first.records, ...second.records].map(({ id }) => id);
    expect(ids).toEqual(all.map(({ id }) => id));
  });

  it('refuses a change that is based on an old revision, and changes nothing', async () => {
    const { browser } = await api.register();
    const i = item();
    await send(browser, [i]);
    const update = item({ id: i.id, expectedRevision: 1 });
    expect((await send(browser, [update])).status).toBe(200);
    const late = await send(browser, [item(), item({ id: i.id, expectedRevision: 1 })]);
    expect([late.status, codeOf(late)]).toEqual([409, 'outdated']);
    const page = await read(browser);
    expect(page.revision).toBe(2);
    expect(page.records).toHaveLength(1);
    expect(page.records[0]?.ciphertext).toBe(update.ciphertext);
    expect((await send(browser, [i])).status).toBe(409);
  });

  it('lets one of many changes at the same moment win', async () => {
    const { browser } = await api.register();
    const i = item();
    await send(browser, [i]);
    const replies = await Promise.all(
      Array.from({ length: 8 }, () => send(browser, [item({ id: i.id, expectedRevision: 1 })])),
    );
    expect(replies.map(({ status }) => status).sort()).toEqual([200, ...Array(7).fill(409)]);
    expect((await read(browser)).revision).toBe(2);
  });

  it('refuses another key version and everything that is not an envelope', async () => {
    const { browser } = await api.register();
    expect(codeOf(await send(browser, [item()], 2))).toBe('outdated');
    for (const ciphertext of [
      Buffer.from(JSON.stringify({ title: 'Plain text of an item' }).repeat(5)).toString(
        'base64url',
      ),
      Buffer.concat([Buffer.from([1, 2]), Buffer.alloc(150)]).toString('base64url'),
      envelope().slice(0, 60),
      envelope(300 * 1024),
    ]) {
      expect((await send(browser, [item({ ciphertext })])).status).toBe(400);
    }
    expect((await send(browser, [{ ...item(), title: 'x' }])).status).toBe(400);
    expect((await send(browser, [])).status).toBe(400);
    expect((await browser.get('/vault/changes?since=-1')).status).toBe(400);
    expect((await read(browser)).revision).toBe(0);
  });

  it('takes a long note but not an endless request', async () => {
    const { browser } = await api.register();
    const long = () => item({ ciphertext: envelope(250 * 1024) });
    expect((await send(browser, [long()])).status).toBe(200);
    expect((await send(browser, Array.from({ length: 5 }, long))).status).toBe(413);
    const elsewhere = await browser.post('/auth/login', { email: 'x'.repeat(150_000) });
    expect(elsewhere.status).toBe(413);
  });
});

describe('another account', () => {
  it('can neither see, change nor use any record', async () => {
    const owner = (await api.register()).browser;
    const other = (await api.register()).browser;
    const [f, t] = [folder(), tag()];
    const history = { id: randomUUID(), ciphertext: envelope() };
    const i = item({ folderId: f.id, tagIds: [t.id] });
    await send(owner, [f, t, i]);
    await send(owner, [{ ...i, expectedRevision: 3, history }]);
    const before = await read(owner);

    expect((await read(other)).records).toEqual([]);
    const refused = [
      item({ id: i.id }),
      item({ id: i.id, expectedRevision: 4 }),
      act('trash-item', i.id, 4),
      act('purge-item', i.id, 4),
      act('restore-item', i.id, 4),
      folder(null, { id: f.id, expectedRevision: 1 }),
      act('purge-folder', f.id, 1),
      { ...tag(), id: t.id, expectedRevision: 2 },
      act('purge-tag', t.id, 2),
    ];
    for (const change of refused) expect((await send(other, [change])).status).toBe(409);
    for (const change of [item({ folderId: f.id }), item({ tagIds: [t.id] }), folder(f.id)]) {
      expect((await send(other, [change])).status).toBe(400);
    }
    const url = `/vault/items/${i.id}/history`;
    expect((await other.get(url)).body).toEqual({ entries: [] });
    expect((await other.send('DELETE', url)).status).toBe(204);
    expect((await other.send('DELETE', `${url}/${history.id}`)).status).toBe(404);

    expect(await read(owner)).toEqual(before);
    expect(passwordHistorySchema.parse((await owner.get(url)).body).entries).toHaveLength(1);
  });

  it('is needed at all: nothing works without a session', async () => {
    const nobody = new api.Browser();
    expect((await nobody.get('/vault/changes')).status).toBe(401);
    expect((await send(nobody, [item()])).status).toBe(401);
    expect((await nobody.get(`/vault/items/${randomUUID()}/history`)).status).toBe(401);
  });
});

describe('folders and tags', () => {
  it('never deletes a folder that still has something in it', async () => {
    const { browser } = await api.register();
    const f = folder();
    const sub = folder(f.id);
    const i = item({ folderId: sub.id });
    await send(browser, [f, sub, i]);
    expect((await send(browser, [act('purge-folder', f.id, 1)])).status).toBe(409);
    expect((await send(browser, [act('purge-folder', sub.id, 2)])).status).toBe(409);
    // Also not one with something in the trash.
    await send(browser, [act('trash-item', i.id, 3)]);
    expect((await send(browser, [act('purge-folder', sub.id, 2)])).status).toBe(409);

    const moved = await send(browser, [
      act('purge-folder', sub.id, 2),
      { ...i, folderId: f.id, expectedRevision: 4 },
    ]);
    expect(moved.status).toBe(200);
    expect(await find(browser, sub.id)).toMatchObject({ ciphertext: null });
    expect(await find(browser, i.id)).toMatchObject({ folderId: f.id, ciphertext: i.ciphertext });
  });

  it('refuses loops and very deep trees', async () => {
    const { browser } = await api.register();
    const a = folder();
    const b = folder(a.id);
    await send(browser, [a, b]);
    expect((await send(browser, [{ ...a, parentId: b.id, expectedRevision: 1 }])).status).toBe(400);
    const chain = [folder(b.id)];
    while (chain.length < 9) chain.push(folder(chain.at(-1)?.id));
    expect((await send(browser, chain)).status).toBe(400);
    expect((await send(browser, chain.slice(0, 8))).status).toBe(200);
  });

  it('deletes a tag only together with its use', async () => {
    const { browser } = await api.register();
    const t = tag();
    const i = item({ tagIds: [t.id] });
    await send(browser, [t, i]);
    expect((await send(browser, [act('purge-tag', t.id, 1)])).status).toBe(409);
    const both = [{ ...i, tagIds: [], expectedRevision: 2 }, act('purge-tag', t.id, 1)];
    expect((await send(browser, both)).status).toBe(200);
  });
});

describe('trash', () => {
  it('can be undone, until the item is deleted for good', async () => {
    const { browser } = await api.register();
    const history = { id: randomUUID(), ciphertext: envelope() };
    const i = item();
    await send(browser, [i]);
    await send(browser, [{ ...i, expectedRevision: 1, history }]);
    // Not without the trash first.
    expect((await send(browser, [act('purge-item', i.id, 2)])).status).toBe(409);
    await send(browser, [act('trash-item', i.id, 2)]);
    expect(await find(browser, i.id)).toMatchObject({ trashedAt: expect.any(String) });
    expect((await send(browser, [act('restore-item', i.id, 3)])).status).toBe(200);
    expect(await find(browser, i.id)).toMatchObject({ trashedAt: null });

    await send(browser, [act('trash-item', i.id, 4)]);
    expect((await send(browser, [act('purge-item', i.id, 5)])).status).toBe(200);
    expect(await find(browser, i.id)).toMatchObject({ ciphertext: null, revision: 6 });
    expect(await api.db.passwordHistory.count({ where: { itemId: i.id } })).toBe(0);
    expect((await send(browser, [act('restore-item', i.id, 6)])).status).toBe(409);
    expect((await send(browser, [{ ...i, expectedRevision: 6 }])).status).toBe(409);
  });

  it('is emptied after the time that the owner chose', async () => {
    const { browser, session } = await api.register();
    const [old, recent, kept] = [item(), item(), item()];
    await send(browser, [old, recent, kept]);
    await send(browser, [act('trash-item', old.id, 1), act('trash-item', recent.id, 2)]);
    const daysAgo = (days: number) => new Date(Date.now() - days * 24 * 60 * 60 * 1000);
    const set = (id: string, days: number) =>
      api.db.vaultItem.update({ where: { id }, data: { deletedAt: daysAgo(days) } });
    await set(old.id, 31);
    await set(recent.id, 8);
    const service = api.app.get(VaultService);

    await service.purgeExpired();
    expect(await find(browser, old.id)).toMatchObject({ ciphertext: null, revision: 6 });
    expect(await find(browser, recent.id)).toMatchObject({ ciphertext: recent.ciphertext });
    expect((await read(browser)).revision).toBe(6);

    const saved = await browser.send('PATCH', '/account/settings', { trashRetentionDays: 7 });
    expect(saved.status).toBe(204);
    await service.purgeExpired();
    expect(await find(browser, recent.id)).toMatchObject({ ciphertext: null });
    expect(await find(browser, kept.id)).toMatchObject({ ciphertext: kept.ciphertext });
    expect(session.trashRetentionDays).toBe(30);
  });
});

describe('password history', () => {
  it('keeps as many entries as the owner chose, and forgets on request', async () => {
    const { browser } = await api.register();
    const i = item();
    await send(browser, [i]);
    const ids: string[] = [];
    for (let revision = 1; revision <= 7; revision += 1) {
      const history = { id: randomUUID(), ciphertext: envelope() };
      ids.unshift(history.id);
      await send(browser, [{ ...i, expectedRevision: revision, history }]);
    }
    const url = `/vault/items/${i.id}/history`;
    const list = async () =>
      passwordHistorySchema.parse((await browser.get(url)).body).entries.map(({ id }) => id);
    expect(await list()).toEqual(ids);

    await browser.send('PATCH', '/account/settings', { passwordHistoryLimit: 5 });
    expect(await list()).toEqual(ids.slice(0, 5));
    const history = { id: randomUUID(), ciphertext: envelope() };
    await send(browser, [{ ...i, expectedRevision: 8, history }]);
    expect(await list()).toEqual([history.id, ...ids.slice(0, 4)]);

    expect((await browser.send('DELETE', `${url}/${ids[0]}`)).status).toBe(204);
    expect(await list()).toHaveLength(4);
    expect((await browser.send('DELETE', url)).status).toBe(204);
    expect(await list()).toEqual([]);
  });
});

describe('before the independent review', () => {
  it('a production server says so and stores nothing', async () => {
    const production = await startApi({ NODE_ENV: 'production' });
    try {
      const { browser, session } = await production.register();
      expect(session.vaultStorage).toBe('closed');
      const reply = await send(browser as unknown as Browser, [item()]);
      expect([reply.status, codeOf(reply)]).toEqual([503, 'vault_closed']);
      const { id } = session.vault;
      expect(await production.db.vaultItem.count({ where: { vaultId: id } })).toBe(0);
    } finally {
      await production.stop();
    }
  });

  it('a development server is for test data', async () => {
    const { browser } = await api.register();
    const session = sessionSchema.parse((await browser.get('/auth/session')).body);
    expect(session.vaultStorage).toBe('test');
  });
});

it('writes no envelope and no record id into the log', async () => {
  const { browser } = await api.register();
  const i = item();
  await send(browser, [i]);
  await send(browser, [i]);
  const logs = api.logs.join('\n');
  expect(logs).toContain('/api/v1/vault/changes');
  expect(logs).not.toContain(i.ciphertext.slice(0, 40));
  expect(logs).not.toContain(i.id);
});

describe('several devices', () => {
  const devices = async (browser: Browser) =>
    devicesSchema.parse((await browser.get('/account/devices')).body).devices;

  it('shows when each device had the complete vault', async () => {
    const { browser } = await api.register();
    expect((await devices(browser))[0]?.lastSyncedAt).toBeNull();
    await send(browser, [item()]);
    await read(browser);
    const [device] = await devices(browser);
    expect(Date.now() - Date.parse(device?.lastSyncedAt ?? '')).toBeLessThan(10_000);
    const state = await api.db.syncState.findFirstOrThrow({
      where: { deviceId: device?.id ?? '' },
    });
    expect(state.lastPulledRevision).toBe(1n);
  });

  it('a revoked device can neither read nor send any more', async () => {
    const { browser } = await api.register();
    const id = (await devices(browser))[0]?.id ?? '';
    await read(browser);
    expect((await browser.send('DELETE', `/account/devices/${id}`)).status).toBe(204);
    expect(codeOf(await browser.get('/vault/changes?since=0'))).toBe('not_signed_in');
    expect(codeOf(await send(browser, [item()]))).toBe('not_signed_in');
  });
});

it('takes the earlier passwords of a restored item and keeps the newest', async () => {
  const { browser } = await api.register();
  await browser.send('PATCH', '/account/settings', { passwordHistoryLimit: 5 });
  const olderHistory = Array.from({ length: 8 }, () => ({
    id: randomUUID(),
    ciphertext: envelope(),
  }));
  const history = { id: randomUUID(), ciphertext: envelope() };
  const i = item({ olderHistory, history });
  expect((await send(browser, [i])).status).toBe(200);
  const reply = await browser.get(`/vault/items/${i.id}/history`);
  const { entries } = passwordHistorySchema.parse(reply.body);
  const kept = [...olderHistory.slice(-4), history].map(({ id }) => id);
  expect(new Set(entries.map(({ id }) => id))).toEqual(new Set(kept));
});

it('gives all earlier passwords in pages, and only the own ones', async () => {
  const [one, two] = [await api.register(), await api.register()];
  const ids: string[] = [];
  for (let at = 0; at < 11; at += 1) {
    const olderHistory = Array.from({ length: 50 }, () => ({
      id: randomUUID(),
      ciphertext: envelope(),
    }));
    ids.push(...olderHistory.map(({ id }) => id));
    await one.browser.send('PATCH', '/account/settings', { passwordHistoryLimit: 50 });
    expect((await send(one.browser, [item({ olderHistory })])).status).toBe(200);
  }
  const page = async (path: string) =>
    allPasswordHistorySchema.parse((await one.browser.get(path)).body);
  const first = await page('/vault/history');
  expect(first).toMatchObject({ more: true });
  const last = await page(`/vault/history?after=${first.entries.at(-1)?.id}`);
  expect(last.more).toBe(false);
  const all = [...first.entries, ...last.entries].map(({ id }) => id);
  expect(all.toSorted()).toEqual(ids.toSorted());
  expect((await two.browser.get('/vault/history')).body).toEqual({ entries: [], more: false });
  expect((await one.browser.get('/vault/history?after=x')).status).toBe(400);
});
