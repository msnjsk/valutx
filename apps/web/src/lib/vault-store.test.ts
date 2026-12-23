import { encryptRecord, type VaultKey } from '@vaultx/crypto';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { type Call, fakeVault, stubServer } from '@/testing';
import {
  changeItem,
  createAccountKeys,
  draftOf,
  emptyDraft,
  type ItemDraft,
  patchItem,
  removeFolder,
  removeTag,
  VaultStore,
} from '@vaultx/vault-client';
import { api } from './api';

let key: VaultKey;
beforeAll(async () => {
  stubServer({});
  const id = { userId: crypto.randomUUID(), vaultId: crypto.randomUUID(), keyVersion: 1 };
  key = (await createAccountKeys('any password', id)).vaultKey;
});

let server: ReturnType<typeof fakeVault>;
let calls: Call[];
let store: VaultStore;
beforeEach(async () => {
  server = fakeVault();
  calls = stubServer(server.routes);
  store = new VaultStore(api, key, 1);
  await store.load();
});
afterEach(() => vi.unstubAllGlobals());

const login = (patch: Partial<ItemDraft> = {}): ItemDraft => ({
  ...emptyDraft('login'),
  title: 'Example',
  values: { username: 'ada', password: 'first' },
  ...patch,
});
async function add(content = login()) {
  const id = crypto.randomUUID();
  await store.save([{ op: 'put-item', id, content }]);
  return id;
}
async function folder(name: string, parentId: string | null = null) {
  const id = crypto.randomUUID();
  await store.save([{ op: 'put-folder', id, content: { name, parentId } }]);
  return id;
}
function get(id: string) {
  const item = store.snapshot().items.get(id);
  if (!item) throw new Error('No such item');
  return item;
}
/** What another device, or the same one after a reload, would see. */
async function reopened() {
  const other = new VaultStore(api, key, 1);
  await other.load();
  return other.snapshot();
}

describe('saving', () => {
  it('remembers when the password changed, whatever else changes', async () => {
    const id = await add();
    const first = get(id).content.passwordChangedAt;
    expect(first).toBe(get(id).content.modifiedAt);
    await new Promise((resolve) => setTimeout(resolve, 5));
    await store.save([patchItem(get(id), { title: 'Other', favourite: true })]);
    expect(get(id).content.passwordChangedAt).toBe(first);
    expect(get(id).content.modifiedAt).not.toBe(first);
    await store.save([patchItem(get(id), { values: { password: 'second' } })]);
    expect(get(id).content.passwordChangedAt).toBe(get(id).content.modifiedAt);
    await store.save([patchItem(get(id), { values: { username: 'ada' } })]);
    expect(get(id).content.passwordChangedAt).toBeUndefined();
    // The server gets no hint: the time is inside the envelope.
    expect(JSON.stringify(calls)).not.toContain('passwordChangedAt');
  });

  it('gives the same content back after a reload', async () => {
    const customFields = [{ label: 'PIN', value: '1', hidden: true }];
    const content = login({ notes: 'Zürich 🔑', customFields });
    const id = await add(content);
    const { items, status } = await reopened();
    expect(status).toBe('ready');
    expect(items.get(id)?.content).toMatchObject(content);
  });

  it('never sends a readable word of any record (marker secret)', async () => {
    const marker = (name: string) => `MARKER-${name}-8f3a`;
    const parent = await folder(marker('folder'));
    const tagId = crypto.randomUUID();
    await store.save([{ op: 'put-tag', id: tagId, content: { name: marker('tag') } }]);
    const id = await add({
      type: 'login',
      title: marker('title'),
      favourite: true,
      values: {
        url: `https://${marker('url')}.example`,
        username: marker('username'),
        password: marker('password'),
        totp: 'GEZDGNBVGY3TQOJQ',
      },
      notes: marker('notes'),
      customFields: [{ label: marker('label'), value: marker('value'), hidden: true }],
      folderId: parent,
      tagIds: [tagId],
    });
    const values = { ...get(id).content.values, password: marker('next') };
    await store.save([patchItem(get(id), { values })]);
    await store.save([{ op: 'trash-item', id }]);

    const sent = JSON.stringify(calls);
    const words = ['MARKER', '8f3a', 'GEZDGNBV', 'login', 'favourite', 'password', 'username'];
    for (const word of words) {
      expect(sent.toLowerCase()).not.toContain(word.toLowerCase());
      // Also not merely encoded, at any of the three alignments of Base64.
      for (const offset of [0, 1, 2]) {
        const encoded = btoa(' '.repeat(offset) + word).slice(offset + 1, -4);
        if (encoded.length >= 4) expect(sent).not.toContain(encoded);
      }
    }
    // The test itself works: the marker is there for the owner.
    expect(JSON.stringify([...(await reopened()).items.values()])).toContain(marker('next'));
    expect(localStorage).toHaveLength(0);
    expect(sessionStorage).toHaveLength(0);
  });

  it('keeps the replaced password, bound to its item', async () => {
    const id = await add();
    server.historyRoute(id);
    const next = { ...draftOf(get(id)), values: { username: 'ada', password: 'second' } };
    await store.save([changeItem(get(id), next)]);
    // No entry if the password stays the same.
    await store.save([patchItem(get(id), { title: 'New name' })]);
    const { entries } = await store.history(id);
    expect(entries.map(({ password }) => password)).toEqual(['first']);

    const other = await add();
    for (const entry of server.history) entry.itemId = other;
    server.historyRoute(other);
    expect(await store.history(other)).toEqual({ entries: [], unreadable: 1 });
  });

  it('does not overwrite a newer version', async () => {
    const id = await add();
    const seen = get(id);
    await store.save([patchItem(seen, { title: 'From another device' })]);
    const late = store.save([patchItem(seen, { title: 'Late' })]);
    await expect(late).rejects.toMatchObject({ code: 'outdated' });
    expect(get(id).content.title).toBe('From another device');
  });

  it('refuses what is too long before anything is sent', async () => {
    const before = calls.length;
    const field = { label: 'x', value: 'y'.repeat(10_000), hidden: false };
    const long = login({ customFields: Array.from({ length: 30 }, () => field) });
    await expect(add(long)).rejects.toMatchObject({ code: 'too-long' });
    await expect(add(login({ title: ' ' }))).rejects.toMatchObject({ code: 'not-valid' });
    expect(calls).toHaveLength(before);
  });

  it('splits many changes into requests that the server takes', async () => {
    const notes = 'n'.repeat(40_000);
    const edits = Array.from({ length: 130 }, () => ({
      op: 'put-item' as const,
      id: crypto.randomUUID(),
      content: login({ notes }),
    }));
    await store.save(edits);
    expect(store.snapshot().items.size).toBe(130);
    const sizes = calls.filter(({ body }) => body).map(({ body }) => body.length);
    expect(sizes.length).toBeGreaterThan(2);
    expect(Math.max(...sizes)).toBeLessThanOrEqual(1_500_000);
  });
});

describe('folders and tags', () => {
  it('deleting a folder moves everything one level up', async () => {
    const top = await folder('Top');
    const middle = await folder('Middle', top);
    const below = await folder('Below', middle);
    const kept = await add(login({ folderId: middle }));
    const trashed = await add(login({ folderId: middle }));
    await store.save([{ op: 'trash-item', id: trashed }]);

    const target = store.snapshot().folders.get(middle);
    if (!target) throw new Error('No folder');
    await store.save(removeFolder(store.snapshot(), target));
    const { items, folders } = await reopened();
    expect(items.get(kept)?.content.folderId).toBe(top);
    expect(items.get(trashed)).toMatchObject({
      trashedAt: expect.any(String),
      content: { folderId: top },
    });
    expect(folders.get(below)?.content.parentId).toBe(top);
    expect(folders.has(middle)).toBe(false);
  });

  it('deleting a tag keeps the items', async () => {
    const id = crypto.randomUUID();
    await store.save([{ op: 'put-tag', id, content: { name: 'Work' } }]);
    const item = await add(login({ tagIds: [id] }));
    await store.save(removeTag(store.snapshot(), id));
    expect(get(item).content.tagIds).toEqual([]);
    expect(store.snapshot().tags.size).toBe(0);
  });
});

describe('a server that is not honest', () => {
  const tamper = (id: string, change: object) => {
    const record = server.records.get(id);
    if (!record) throw new Error('No record');
    server.records.set(id, { ...record, ...change } as typeof record);
  };

  it('cannot exchange the content of two items', async () => {
    const [a, b] = [await add(login({ title: 'Bank' })), await add(login({ title: 'Forum' }))];
    const cipher = server.records.get(b)?.ciphertext;
    tamper(a, { ciphertext: cipher });
    const { items, unreadable } = await reopened();
    expect([...unreadable]).toEqual([a]);
    expect(items.has(a)).toBe(false);
    expect(items.get(b)?.content.title).toBe('Forum');
  });

  it('cannot pass a folder off as a tag, or change a byte', async () => {
    const [f, item] = [await folder('Private'), await add()];
    const folderRecord = server.records.get(f);
    if (!folderRecord) throw new Error('No record');
    const { id, revision, keyVersion, createdAt, ciphertext } = folderRecord;
    server.records.set(f, { kind: 'tag', id, revision, keyVersion, createdAt, ciphertext });
    const text = server.records.get(item)?.ciphertext ?? '';
    const middle = Math.floor(text.length / 2);
    const other = text[middle] === 'A' ? 'B' : 'A';
    tamper(item, { ciphertext: text.slice(0, middle) + other + text.slice(middle + 1) });
    const { tags, items, unreadable } = await reopened();
    expect(tags.size + items.size).toBe(0);
    expect([...unreadable].sort()).toEqual([f, item].sort());
  });

  it('cannot move an item: the encrypted folder counts, and the user is told', async () => {
    const [mine, shared] = [await folder('Mine'), await folder('Shared')];
    const id = await add(login({ folderId: mine }));
    tamper(id, { folderId: shared });
    const { items, altered } = await reopened();
    expect(items.get(id)?.content.folderId).toBe(mine);
    expect([...altered]).toEqual([id]);
  });

  it('cannot put readable content into the vault', async () => {
    const id = await add();
    const plain = new TextEncoder().encode(JSON.stringify(get(id).content));
    const fake = btoa(String.fromCharCode(1, 1, ...plain)).replace(/=+$/, '');
    tamper(id, { ciphertext: fake.replaceAll('+', '-').replaceAll('/', '_') });
    expect((await reopened()).unreadable.size).toBe(1);
  });

  it('is noticed when it returns to an older state', async () => {
    await add();
    server.state.revision = 0;
    server.records.clear();
    await store.load();
    expect(store.snapshot().older).toBe(true);
    expect(store.snapshot().items.size).toBe(1);
  });

  it('cannot make the page read forever', async () => {
    server.routes['GET /vault/changes'] = () => ({
      json: { records: [], revision: 0, more: true },
    });
    const other = new VaultStore(api, key, 1);
    await other.load();
    expect(other.snapshot().status).toBe('failed');
  });
});

it('does not accept content of a later version', async () => {
  const id = await add();
  const content = { ...get(id).content, schemaVersion: 2 };
  const bytes = new TextEncoder().encode(JSON.stringify(content));
  const envelope = await encryptRecord(key, { purpose: 'vault-item', recordId: id }, bytes);
  const record = server.records.get(id);
  const text = btoa(String.fromCharCode(...envelope)).replace(/=+$/, '');
  const ciphertext = text.replaceAll('+', '-').replaceAll('/', '_');
  server.records.set(id, { ...record, ciphertext } as never);
  expect((await reopened()).unreadable.size).toBe(1);
});

it('drops everything when it is closed, also what arrives later', async () => {
  await add();
  const loading = store.load();
  store.close();
  await loading;
  expect(store.snapshot().items.size).toBe(0);
});
