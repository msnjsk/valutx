import { ApiError } from '@vaultx/api-client';
import { emptyDraft, VaultStore } from '@vaultx/vault-client';
import type { VaultChange, VaultRecord } from '@vaultx/validation';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VaultReplies, VaultRequest } from './messages';
import { type Handover, VaultHost } from './vault-host';
import { testVaultKey } from './testing';

/** A server that keeps envelopes and nothing else. */
function server() {
  const records = new Map<string, VaultRecord>();
  const sent: string[] = [];
  let revision = 0;
  let isSignedOut = false;
  return {
    records,
    sent,
    signOut: () => (isSignedOut = true),
    vaultChanges: async () => {
      if (isSignedOut) throw new ApiError(401, 'not_signed_in', 'x');
      return { records: [...records.values()], revision, more: false };
    },
    changeVault: async ({
      keyVersion,
      changes,
    }: {
      keyVersion: number;
      changes: VaultChange[];
    }) => {
      sent.push(JSON.stringify(changes));
      for (const change of changes) {
        if (change.op !== 'put-item') continue;
        const { id, ciphertext, folderId, tagIds } = change;
        revision += 1;
        const createdAt = '2026-12-23T00:00:00.000Z';
        records.set(id, {
          kind: 'item',
          id,
          revision,
          keyVersion,
          createdAt,
          ciphertext,
          folderId,
          tagIds,
          trashedAt: null,
        });
      }
      return { revision };
    },
    passwordHistory: async () => [],
    allPasswordHistory: () => Promise.resolve({ entries: [], more: false }),
  };
}

const events = { onLocked: vi.fn(), clearClipboard: vi.fn() };
let api: ReturnType<typeof server>;
let host: VaultHost;
let handover: Handover;
let signedOut: () => void;
const ids = { mail: crypto.randomUUID(), shop: crypto.randomUUID() };
const MAIL = 'https://mail.example.com/login';

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  events.onLocked.mockClear();
  events.clearClipboard.mockClear();
  api = server();
  const vaultKey = await testVaultKey();
  const store = new VaultStore(api, vaultKey, 1);
  await store.load();
  const item = (id: string, title: string, values: Record<string, string>) =>
    ({
      op: 'put-item',
      id,
      basedOn: 0,
      content: { ...emptyDraft('login'), title, values },
    }) as const;
  await store.save([
    item(ids.mail, 'Mail', {
      url: 'https://example.com',
      username: 'ada',
      password: 'secret-1',
      totp: 'JBSWY3DPEHPK3PXP',
    }),
    item(ids.shop, 'Shop', {
      url: 'https://shop.test',
      email: 'ada@shop.test',
      password: 'secret-2',
    }),
  ]);
  api.sent.length = 0;
  handover = {
    vaultKey,
    server: 'https://vault.test',
    token: 't',
    autoLockSeconds: 300,
    clipboardClearSeconds: 30,
    writable: true,
  };
  host = new VaultHost(events, (_handover, onSignedOut) => {
    signedOut = onSignedOut;
    return api;
  });
  await host.start(handover);
});
afterEach(() => vi.useRealTimers());

async function ask<T extends VaultRequest['type']>(
  request: Extract<VaultRequest, { type: T }>,
): Promise<VaultReplies[T]> {
  const reply = await host.handle(request);
  if (!reply?.ok) throw new Error(reply?.error ?? 'locked');
  return reply.value as VaultReplies[T];
}
const view = (more: Partial<Extract<VaultRequest, { type: 'view' }>> = {}) =>
  ask({ type: 'view', query: '', recent: [], ...more });
const submit = (username: string, password: string, url = MAIL, tabId = 1) =>
  ask({ type: 'submitted', tabId, url, username, password });

describe('what the vault gives out', () => {
  it('lists have no secrets', async () => {
    const all = await view({ query: 'a', url: MAIL, recent: [ids.shop] });
    expect(all.matches.map(({ title }) => title)).toEqual(['Mail']);
    expect(all.recent.map(({ title }) => title)).toEqual(['Shop']);
    expect(JSON.stringify(all)).not.toMatch(/secret-|JBSWY/);
  });
  it('a login only for its own website', async () => {
    expect(await ask({ type: 'credential', id: ids.mail, url: MAIL })).toEqual({
      username: 'ada',
      password: 'secret-1',
    });
    for (const url of [
      'https://shop.test',
      'http://mail.example.com',
      'https://example.com.evil.test',
      'about:blank',
    ]) {
      await expect(ask({ type: 'credential', id: ids.mail, url })).rejects.toThrow(
        'does not belong',
      );
    }
  });
  it('one value at a time', async () => {
    expect(await ask({ type: 'secret', id: ids.shop, field: 'username' })).toBe('ada@shop.test');
    expect(await ask({ type: 'secret', id: ids.mail, field: 'code' })).toMatch(/^\d{6}$/);
    await expect(ask({ type: 'secret', id: ids.shop, field: 'code' })).rejects.toThrow(
      'no such entry',
    );
  });
  it('the key cannot be read, not even inside the extension', () => {
    expect(handover.vaultKey.key.extractable).toBe(false);
  });
});

describe('locking', () => {
  it('after the time without use, also after the computer slept', async () => {
    vi.setSystemTime(Date.now() + 299_000);
    await view();
    vi.setSystemTime(Date.now() + 299_000);
    // Websites do not keep the vault open.
    expect(await ask({ type: 'page', tabId: 1, url: MAIL })).toEqual({
      count: 1,
      suggestion: false,
    });
    vi.setSystemTime(Date.now() + 1_000);
    expect(await host.handle({ type: 'credential', id: ids.mail, url: MAIL })).toBeUndefined();
    expect(events.onLocked).toHaveBeenCalledExactlyOnceWith(false);
  });
  it('by the user, and then answers nothing and empties the clipboard', async () => {
    await ask({ type: 'copied' });
    await ask({ type: 'lock' });
    expect(events.clearClipboard).toHaveBeenCalledOnce();
    expect(await host.handle({ type: 'view', query: '', recent: [] })).toBeUndefined();
  });
  it('when the server ends the session', () => {
    signedOut();
    expect(events.onLocked).toHaveBeenCalledExactlyOnceWith(true);
  });
  it('empties the clipboard after the time', async () => {
    await ask({ type: 'copied' });
    vi.advanceTimersByTime(29_000);
    await ask({ type: 'copied' });
    vi.advanceTimersByTime(29_000);
    expect(events.clearClipboard).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1_000);
    expect(events.clearClipboard).toHaveBeenCalledOnce();
  });
});

describe('saving what was typed', () => {
  const suggestion = async (tabId = 1) => (await view({ tabId })).suggestion;

  it('offers a new login and saves it encrypted, only after a yes', async () => {
    await submit('bob', 'typed-secret');
    expect(await suggestion()).toEqual({
      kind: 'save',
      site: 'mail.example.com',
      username: 'bob',
      title: 'mail.example.com',
    });
    expect(await suggestion(2)).toBeNull();
    expect(api.sent).toEqual([]);
    await ask({ type: 'accept', tabId: 1 });
    expect(api.sent.join()).not.toMatch(/typed-secret|bob|example/);
    const { matches } = await view({ url: MAIL, tabId: 1 });
    expect(matches.map(({ username }) => username).sort()).toEqual(['ada', 'bob']);
    expect(await suggestion()).toBeNull();
  });
  it('offers a changed password, and keeps the old one in the history', async () => {
    await submit('ADA', 'secret-new');
    expect(await suggestion()).toMatchObject({ kind: 'update', title: 'Mail' });
    await ask({ type: 'accept', tabId: 1 });
    expect(await ask({ type: 'secret', id: ids.mail, field: 'password' })).toBe('secret-new');
    expect(JSON.parse(api.sent[0] ?? '')[0]).toHaveProperty('history.ciphertext');
  });
  it('says nothing about a login that is already there', async () => {
    await submit('ada', 'secret-1');
    expect(await suggestion()).toBeNull();
  });
  it('remembers the name from a first step, but only on the same website', async () => {
    await submit('bob', '');
    expect(await suggestion()).toBeNull();
    await submit('', 'typed', 'https://login.example.com/2');
    expect(await suggestion()).toMatchObject({ kind: 'save', username: 'bob' });
    await submit('bob', '');
    await submit('', 'typed', 'https://evil.test/');
    expect(await suggestion()).toMatchObject({ site: 'evil.test', username: '' });
  });
  it('a website cannot change a login of another one', async () => {
    await submit('ada', 'wrong', 'https://evil.test/');
    expect(await suggestion()).toMatchObject({ kind: 'save', site: 'evil.test' });
  });
  it('forgets after a no, after a while, and when the tab closes', async () => {
    await submit('bob', 'typed');
    await ask({ type: 'dismiss', tabId: 1 });
    expect(await suggestion()).toBeNull();
    await submit('bob', 'typed');
    await ask({ type: 'forget-tab', tabId: 1 });
    expect(await suggestion()).toBeNull();
    await submit('bob', 'typed');
    for (let minute = 0; minute < 10; minute += 1) {
      vi.setSystemTime(Date.now() + 60_000);
      await view();
    }
    expect(await suggestion()).toBeNull();
  });
  it('keeps nothing if the server does not store items', async () => {
    await host.start({ ...handover, writable: false });
    await submit('bob', 'typed');
    expect(await suggestion()).toBeNull();
  });
});
