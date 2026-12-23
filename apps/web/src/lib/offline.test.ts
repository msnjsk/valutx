import 'fake-indexeddb/auto';
import type { VaultKey } from '@vaultx/crypto';
import type { Session } from '@vaultx/validation';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { accountWith, type Call, fakeVault, refuse, stubServer } from '@/testing';
import { changeItem, draftOf, emptyDraft, patchItem, removeFolder } from './items';
import { openVault, passwordKeys } from './keys';
import {
  closeCopies,
  countPending,
  createCopy,
  deleteCopy,
  openCopy,
  readSeen,
  savedSession,
} from './offline-copy';
import { type ItemDraft, VaultStore } from './vault-store';

const PASSWORD = 'violet anchor teaspoon glacier 9';
let session: Session;
let key: VaultKey;
beforeAll(async () => {
  stubServer({});
  session = await accountWith(PASSWORD);
  key = await openVault(session, (await passwordKeys(PASSWORD, session)).wrappingKey);
});

let server: ReturnType<typeof fakeVault>;
let calls: Call[];
let change: (body: string) => object;
/** The device with a copy, and another one that is always online. */
let mine: VaultStore;
let other: VaultStore;
beforeEach(async () => {
  server = fakeVault();
  const post = server.routes['POST /vault/changes'];
  const get = server.routes['GET /vault/changes'];
  if (!post || !get) throw new Error('No routes');
  change = post;
  calls = stubServer(server.routes);
  mine = await device();
  other = new VaultStore(key, 1);
  await other.load();
});
afterEach(async () => {
  await deleteCopy(session.vault.id);
  vi.unstubAllGlobals();
});

/** Starts the browser again: only what is on the disk is left. */
async function device() {
  const store = new VaultStore(key, 1, await createCopy(session), undefined, session.vault.id);
  await store.load();
  return store;
}
const NETWORK = () => {
  throw new TypeError('Failed to fetch');
};
let routes: typeof server.routes;
async function goOffline() {
  routes = { ...server.routes };
  for (const route of Object.keys(routes)) server.routes[route] = NETWORK;
  await mine.load();
}
async function goOnline() {
  Object.assign(server.routes, routes);
  await mine.load();
}
/** The other device uses the server while this one cannot. */
async function elsewhere(task: () => Promise<unknown>) {
  const offline = { ...server.routes };
  Object.assign(server.routes, routes);
  await other.load();
  await task();
  Object.assign(server.routes, offline);
}
const login = (patch: Partial<ItemDraft> = {}): ItemDraft => ({
  ...emptyDraft('login'),
  title: 'Example',
  values: { username: 'ada', password: 'first' },
  ...patch,
});
async function add(store: VaultStore, content = login()) {
  const id = crypto.randomUUID();
  await store.save([{ op: 'put-item', id, content }]);
  return id;
}
async function folder(store: VaultStore, name: string, parentId: string | null = null) {
  const id = crypto.randomUUID();
  await store.save([{ op: 'put-folder', id, content: { name, parentId } }]);
  return id;
}
const items = (store: VaultStore) => [...store.snapshot().items.values()];
const titles = (store: VaultStore) =>
  items(store)
    .map(({ content }) => content.title)
    .sort();
function get(store: VaultStore, id: string) {
  const item = store.snapshot().items.get(id);
  if (!item) throw new Error('No such item');
  return item;
}
const rename = (store: VaultStore, id: string, title: string) =>
  store.save([patchItem(get(store, id), { title })]);
const withPassword = (store: VaultStore, id: string, password: string) =>
  store.save([patchItem(get(store, id), { values: { username: 'ada', password } })]);
/** Both devices show the same, and nothing waits. */
async function settled() {
  await other.load();
  const { pending, items, folders, tags, altered } = mine.snapshot();
  expect(pending.size).toBe(0);
  expect(altered.size).toBe(0);
  expect({ items, folders, tags }).toEqual({
    items: other.snapshot().items,
    folders: other.snapshot().folders,
    tags: other.snapshot().tags,
  });
}

/** Everything in the database of this browser, as text. */
async function disk(): Promise<string> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('vaultx');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new Error('IndexedDB'));
  });
  const parts: unknown[] = [];
  for (const name of db.objectStoreNames) {
    const request = db.transaction(name).objectStore(name).getAll();
    parts.push(
      name,
      await new Promise((resolve) => {
        request.onsuccess = () => resolve(request.result);
      }),
    );
  }
  db.close();
  return JSON.stringify(parts);
}

describe('without a connection', () => {
  it('opens, creates, edits and deletes, and sends it later', async () => {
    const [edited, trashed, purged] = [await add(mine), await add(mine), await add(mine)];
    await mine.save([{ op: 'trash-item', id: purged }]);
    await goOffline();
    mine = await device();
    expect(mine.snapshot()).toMatchObject({ status: 'ready', stale: true, offline: true });
    expect(mine.snapshot().lastSyncedAt).not.toBeNull();

    const created = await add(mine, login({ title: 'New' }));
    await rename(mine, edited, 'Edited');
    await mine.save([{ op: 'trash-item', id: trashed }]);
    await mine.save([{ op: 'purge-item', id: purged }]);
    expect(mine.snapshot().pending.size).toBe(4);
    mine = await device();
    expect(titles(mine)).toEqual(['Edited', 'Example', 'New']);
    expect(get(mine, trashed).trashedAt).not.toBeNull();

    await goOnline();
    await settled();
    expect(get(other, created).content.title).toBe('New');
    expect(get(other, edited).content.title).toBe('Edited');
    expect(get(other, trashed).trashedAt).not.toBeNull();
    expect(other.snapshot().items.has(purged)).toBe(false);
    expect(mine.snapshot().notes).toEqual([]);
  });

  it('sends several changes of one item, with every replaced password', async () => {
    const id = await add(mine);
    await goOffline();
    await withPassword(mine, id, 'second');
    await withPassword(mine, id, 'third');
    await mine.save([{ op: 'trash-item', id }]);
    expect((await mine.history(id).catch(() => null)) ?? 'offline').toBe('offline');
    await goOnline();
    await settled();
    expect(get(other, id)).toMatchObject({ trashedAt: expect.any(String) });
    server.historyRoute(id);
    const { entries } = await other.history(id);
    expect(entries.map(({ password }) => password)).toEqual(['second', 'first']);
  });

  it('something created and deleted in between never reaches the server', async () => {
    await goOffline();
    const id = await add(mine);
    await mine.save([{ op: 'trash-item', id }]);
    await mine.save([{ op: 'purge-item', id }]);
    expect(mine.snapshot().pending.size).toBe(0);
    await goOnline();
    expect(server.records.size).toBe(0);
  });

  it('builds a tree of folders with items in the right order', async () => {
    await goOffline();
    const top = await folder(mine, 'Top');
    const below = await folder(mine, 'Below', top);
    const id = await add(mine, login({ folderId: below }));
    // The order of the ids must not matter.
    await goOnline();
    await settled();
    expect(get(other, id).content.folderId).toBe(below);
    const sent = JSON.parse(calls.findLast(({ body }) => body)?.body ?? '{}') as {
      changes: { id: string }[];
    };
    expect(sent.changes.map((entry) => entry.id)).toEqual([top, below, id]);
  });

  it('keeps only ciphertext on the disk (marker secret)', async () => {
    const marker = (name: string) => `MARKER-${name}-8f3a`;
    const content = login({
      title: marker('title'),
      notes: marker('notes'),
      values: { url: marker('url'), username: marker('user'), password: marker('password') },
    });
    const id = await add(mine, content);
    await folder(mine, marker('folder'));
    await goOffline();
    await withPassword(mine, id, marker('next'));
    await folder(mine, marker('waiting'));
    const text = await disk();
    // The test itself works: the copy, the session and the waiting changes are there.
    expect(text).toContain(session.vault.wrappedVaultKey);
    expect(text).toContain('put');
    for (const word of ['MARKER', '8f3a', 'username', 'passwordChangedAt', PASSWORD, 'violet']) {
      expect(text.toLowerCase()).not.toContain(word.toLowerCase());
      for (const offset of [0, 1, 2]) {
        const encoded = btoa(' '.repeat(offset) + word).slice(offset + 1, -4);
        if (encoded.length >= 4) expect(text).not.toContain(encoded);
      }
    }
    expect(localStorage).toHaveLength(0);
  });
});

describe('an answer that gets lost', () => {
  const loseAnswer = () => {
    server.routes['POST /vault/changes'] = (body) => {
      change(body);
      server.routes['POST /vault/changes'] = change;
      return NETWORK();
    };
  };
  it('does not create anything twice', async () => {
    loseAnswer();
    const id = await add(mine);
    expect(mine.snapshot().pending.size).toBe(1);
    // Edited before it is known that the first version arrived.
    await withPassword(mine, id, 'second');
    await withPassword(mine, id, 'third');
    await mine.load();
    await settled();
    expect(items(mine)).toHaveLength(1);
    expect(get(other, id).content.values['password']).toBe('third');
    server.historyRoute(id);
    const { entries } = await other.history(id);
    expect(entries.map(({ password }) => password)).toEqual(['second', 'first']);
  });

  it('does not take its own change for one of another device', async () => {
    const id = await add(mine);
    loseAnswer();
    await rename(mine, id, 'Mine');
    await elsewhere2(() => rename(other, id, 'Later, on top of it'));
    await mine.load();
    // It cannot know that the other version contains this one, so it keeps both. Nothing is lost.
    expect(titles(mine)).toEqual(['Later, on top of it', 'Mine']);
  });
  const elsewhere2 = async (task: () => Promise<unknown>) => {
    await other.load();
    await task();
  };

  it('restoring after a lost move to the trash restores', async () => {
    const id = await add(mine);
    loseAnswer();
    await mine.save([{ op: 'trash-item', id }]);
    await mine.save([{ op: 'restore-item', id }]);
    await mine.load();
    await settled();
    expect(get(other, id).trashedAt).toBeNull();
  });
});

describe('changed in two places', () => {
  let id: string;
  beforeEach(async () => {
    id = await add(mine);
    await goOffline();
  });

  it('keeps both versions, and the one of the server stays in its place', async () => {
    await withPassword(mine, id, 'mine');
    await elsewhere(() => withPassword(other, id, 'theirs'));
    await goOnline();
    await settled();
    expect(get(mine, id).content.values['password']).toBe('theirs');
    const copy = items(mine).find(({ content }) => content.conflictOf === id);
    expect(copy?.content.values['password']).toBe('mine');
    expect(mine.snapshot().notes).toEqual([{ kind: 'copy', name: 'Example' }]);
    // The replaced password moved along and opens under the new id.
    if (!copy) throw new Error('No copy');
    server.historyRoute(copy.id);
    expect(await other.history(copy.id)).toMatchObject({
      entries: [{ password: 'first' }],
      unreadable: 0,
    });
  });

  it('gives the same result whichever clock is ahead', async () => {
    vi.useFakeTimers({ now: Date.now() + 3_600_000, toFake: ['Date'] });
    await rename(mine, id, 'Mine');
    vi.useRealTimers();
    await elsewhere(() => rename(other, id, 'Theirs'));
    await goOnline();
    expect(get(mine, id).content.title).toBe('Theirs');
    expect(titles(mine)).toEqual(['Mine', 'Theirs']);
  });

  it('makes no copy if both made the same change', async () => {
    await rename(mine, id, 'Same');
    await elsewhere(() => rename(other, id, 'Same'));
    await goOnline();
    await settled();
    expect(titles(mine)).toEqual(['Same']);
  });

  it('an edit here wins over the trash there', async () => {
    await rename(mine, id, 'Edited');
    await elsewhere(() => other.save([{ op: 'trash-item', id }]));
    await goOnline();
    await settled();
    expect(get(mine, id)).toMatchObject({ trashedAt: null, content: { title: 'Edited' } });
  });

  it('an edit there wins over the trash here, and the user is told', async () => {
    await mine.save([{ op: 'trash-item', id }]);
    await elsewhere(() => rename(other, id, 'Edited'));
    await goOnline();
    await settled();
    expect(get(mine, id)).toMatchObject({ trashedAt: null, content: { title: 'Edited' } });
    expect(mine.snapshot().notes).toEqual([{ kind: 'edit-won', name: 'Edited' }]);
  });

  it('an edit survives the final deletion there as a new item', async () => {
    await rename(mine, id, 'Edited');
    await elsewhere(async () => {
      await other.save([{ op: 'trash-item', id }]);
      await other.save([{ op: 'purge-item', id }]);
    });
    await goOnline();
    await settled();
    expect(titles(mine)).toEqual(['Edited']);
    expect(mine.snapshot().items.has(id)).toBe(false);
    expect(mine.snapshot().notes).toEqual([{ kind: 'copy-of-deleted', name: 'Edited' }]);
  });

  it('what was restored there is not deleted from here', async () => {
    await mine.save([{ op: 'trash-item', id }]);
    await goOnline();
    await goOffline();
    await mine.save([{ op: 'purge-item', id }]);
    await elsewhere(() => other.save([{ op: 'restore-item', id }]));
    await goOnline();
    await settled();
    expect(get(mine, id).trashedAt).toBeNull();
  });

  it('a form that was opened before a change of another device is refused', async () => {
    const seen = get(mine, id);
    await elsewhere(() => rename(other, id, 'Theirs'));
    await goOnline();
    const late = mine.save([changeItem(seen, { ...draftOf(seen), title: 'Late' })]);
    await expect(late).rejects.toMatchObject({ code: 'outdated' });
    expect(mine.snapshot().pending.size).toBe(0);
  });
});

describe('folders and tags', () => {
  it('a folder that got something new elsewhere stays', async () => {
    const f = await folder(mine, 'Bills');
    await goOffline();
    const target = mine.snapshot().folders.get(f);
    if (!target) throw new Error('No folder');
    await mine.save(removeFolder(mine.snapshot(), target));
    let inside = '';
    await elsewhere(async () => {
      inside = await add(other, login({ folderId: f }));
    });
    await goOnline();
    await settled();
    expect(get(mine, inside).content.folderId).toBe(f);
    expect(mine.snapshot().notes).toEqual([{ kind: 'folder-kept', name: 'Bills' }]);
  });

  it('an item for a folder that is gone is saved without it', async () => {
    const f = await folder(mine, 'Bills');
    await goOffline();
    const id = await add(mine, login({ folderId: f }));
    await elsewhere(() => other.save([{ op: 'purge-folder', id: f }]));
    await goOnline();
    await settled();
    expect(get(mine, id).content.folderId).toBeNull();
  });

  it('two moves that would make a loop do not', async () => {
    const [a, b] = [await folder(mine, 'A'), await folder(mine, 'B')];
    await goOffline();
    await mine.save([{ op: 'put-folder', id: a, content: { name: 'A', parentId: b } }]);
    await elsewhere(() =>
      other.save([{ op: 'put-folder', id: b, content: { name: 'B', parentId: a } }]),
    );
    await goOnline();
    await settled();
    expect(mine.snapshot().folders.get(a)?.content.parentId).toBeNull();
    expect(mine.snapshot().folders.get(b)?.content.parentId).toBe(a);
  });

  it('a folder renamed twice keeps the name of the server, and the user is told', async () => {
    const f = await folder(mine, 'Bills');
    await goOffline();
    const named = (name: string) => [
      { op: 'put-folder' as const, id: f, content: { name, parentId: null } },
    ];
    await mine.save(named('Mine'));
    await elsewhere(() => other.save(named('Theirs')));
    await goOnline();
    await settled();
    expect(mine.snapshot().folders.get(f)?.content.name).toBe('Theirs');
    expect(mine.snapshot().notes).toEqual([{ kind: 'name-lost', name: 'Mine' }]);
  });
});

describe('a server that says no', () => {
  it('a refused change is taken back and the user sees why', async () => {
    server.routes['POST /vault/changes'] = () => refuse(409, 'vault_full');
    await expect(add(mine)).rejects.toMatchObject({ code: 'vault_full' });
    expect(mine.snapshot().pending.size).toBe(0);
    expect(items(mine)).toHaveLength(0);
  });

  it('changes that already waited stay, with the reason, until they are given up', async () => {
    await goOffline();
    await add(mine);
    await goOnline();
    await goOffline();
    await add(mine);
    routes['POST /vault/changes'] = () => refuse(409, 'vault_full');
    await goOnline();
    expect(mine.snapshot()).toMatchObject({ refused: 'vault_full' });
    expect(mine.snapshot().pending.size).toBe(1);
    await mine.discardPending();
    expect(mine.snapshot()).toMatchObject({ refused: null });
    expect(items(mine)).toHaveLength(1);
  });

  it('does not end up in a loop if everything is always outdated', async () => {
    server.routes['POST /vault/changes'] = () => refuse(409, 'outdated');
    await expect(add(mine)).rejects.toMatchObject({ code: 'outdated' });
  });

  it('is noticed after a restart when it returns to an older state, and can be accepted', async () => {
    await add(mine);
    await add(mine);
    await goOffline();
    const waiting = await add(mine, login({ title: 'Waiting' }));
    server.state.revision = 0;
    server.records.clear();
    const sent = calls.length;
    await goOnline();
    mine = await device();
    expect(mine.snapshot().older).toBe(true);
    expect(items(mine)).toHaveLength(3);
    // Nothing is sent before the user decided.
    expect(calls.slice(sent).some(({ body }) => body)).toBe(false);
    await mine.acceptOlder();
    expect(mine.snapshot()).toMatchObject({ older: false, status: 'ready' });
    expect([...mine.snapshot().items.keys()]).toEqual([waiting]);
  });

  it('is also noticed without a copy, because the number is remembered', async () => {
    await add(mine);
    const id = session.vault.id;
    const seen = await readSeen(id);
    expect(seen).toEqual({ keyVersion: 1, revision: 1 });
    server.state.revision = 0;
    server.records.clear();
    const fresh = new VaultStore(key, 1, undefined, seen, id);
    await fresh.load();
    expect(fresh.snapshot()).toMatchObject({ older: true, status: 'ready' });
    await fresh.load();
    expect(fresh.snapshot().older).toBe(true);
  });
});

describe('a session that ended, or a revoked device', () => {
  it('cannot open the vault any more, but unsent changes wait for the next sign-in', async () => {
    await add(mine, login({ title: 'Old' }));
    await goOffline();
    await add(mine, login({ title: 'Unsent' }));
    expect(await savedSession()).toEqual(session);
    await closeCopies();
    expect(await savedSession()).toBeUndefined();
    const text = await disk();
    expect(text).not.toContain(session.vault.wrappedVaultKey);
    expect(text).not.toContain(session.user.email);
    expect(await countPending(session.vault.id)).toBe(1);

    Object.assign(server.routes, routes);
    mine = await device();
    await settled();
    expect(titles(mine)).toEqual(['Old', 'Unsent']);
  });

  it('signing out leaves nothing behind but the numbers', async () => {
    await add(mine);
    await deleteCopy(session.vault.id);
    expect(await openCopy(session.vault.id)).toBeUndefined();
    const text = await disk();
    expect(text).not.toContain('ciphertext');
    expect(text).not.toContain(session.user.email);
  });

  it('a store whose copy was removed in another tab keeps working without it', async () => {
    await add(mine);
    await deleteCopy(session.vault.id);
    await mine.load();
    await mine.load();
    expect(mine.snapshot()).toMatchObject({ offline: false, status: 'ready' });
    await add(mine);
    expect(items(mine)).toHaveLength(2);
    expect(await openCopy(session.vault.id)).toBeUndefined();
  });
});

it('two tabs share the waiting changes and do not overwrite each other', async () => {
  const id = await add(mine);
  await goOffline();
  const tab = await device();
  await rename(tab, id, 'From the other tab');
  await expect(rename(mine, id, 'Late')).rejects.toMatchObject({ code: 'outdated' });
  expect(get(mine, id).content.title).toBe('From the other tab');
  await rename(mine, id, 'Now');
  await goOnline();
  await settled();
  expect(titles(mine)).toEqual(['Now']);
});
