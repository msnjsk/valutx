import { afterEach, describe, expect, it, vi } from 'vitest';
import { copySecret } from './clipboard';
import {
  emptyDraft,
  folderTree,
  type ItemDraft,
  searchItems,
  type VaultFolder,
  type VaultItem,
  webAddress,
  websiteOf,
} from '@vaultx/vault-client';

const time = '2026-01-01T00:00:00.000Z';
const item = (patch: Partial<ItemDraft>): VaultItem => ({
  id: crypto.randomUUID(),
  revision: 1,
  createdAt: time,
  trashedAt: null,
  content: { ...emptyDraft('login'), ...patch, schemaVersion: 1, modifiedAt: time },
});
const folder = (id: string, name: string, parentId: string | null): [string, VaultFolder] => [
  id,
  { id, revision: 1, content: { schemaVersion: 1, modifiedAt: time, name, parentId } },
];

describe('search', () => {
  const folders = new Map([folder('a', 'Work', null), folder('b', 'Servers', 'a')]);
  const tags = new Map([
    [
      't',
      {
        id: 't',
        revision: 1,
        content: { schemaVersion: 1 as const, modifiedAt: time, name: 'Urgent' },
      },
    ],
  ]);
  const values = { url: 'https://mail.example.org', username: 'ada', password: 'hunter2' };
  const mail = item({ title: 'Post', values, notes: 'secret note', folderId: 'b', tagIds: ['t'] });
  const wifi = item({ type: 'wifi', title: 'Home', values: { network: 'attic' } });
  const find = (query: string) => searchItems([mail, wifi], query, { folders, tags });

  it.each(['post', 'EXAMPLE.org', 'ada', 'servers', 'work', 'urgent', 'login ada'])(
    'finds by %s',
    (query) => expect(find(query)).toEqual([mail]),
  );
  it('finds by category', () => expect(find('wi-fi')).toEqual([wifi]));
  it.each(['hunter2', 'secret note', 'ada attic'])('does not find by %s', (query) =>
    expect(find(query)).toEqual([]),
  );
});

it('makes links from web addresses only', () => {
  expect(webAddress('example.org/login')?.href).toBe('https://example.org/login');
  expect(webAddress('nas.local:5000')?.href).toBe('https://nas.local:5000/');
  expect(websiteOf(item({ values: { url: 'https://www.example.org/a?b' } }))).toBe('example.org');
  for (const text of ['javascript:alert(1)', 'data:text/html,x', 'file:///c:/x', '', undefined]) {
    expect(webAddress(text)).toBeUndefined();
  }
});

it('orders folders as a tree and survives a loop', () => {
  const folders = new Map([
    folder('b', 'B', null),
    folder('a2', 'A 10', 'a'),
    folder('a1', 'A 2', 'a'),
    folder('a', 'A', null),
    folder('x', 'X', 'y'),
    folder('y', 'Y', 'x'),
  ]);
  const names = folderTree(folders).map(({ folder: { content }, depth }) => [content.name, depth]);
  expect(names.slice(0, 4)).toEqual([
    ['A', 0],
    ['A 2', 1],
    ['A 10', 1],
    ['B', 0],
  ]);
  expect(names).toHaveLength(6);
});

describe('clipboard', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  const stub = () => {
    vi.useFakeTimers();
    const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue();
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    return writeText;
  };

  it('is emptied after the chosen time', async () => {
    const writeText = stub();
    await copySecret('hunter2', 30);
    await vi.advanceTimersByTimeAsync(29_000);
    expect(writeText).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(writeText).toHaveBeenLastCalledWith('');
  });

  it('is left alone after something else was copied', async () => {
    const writeText = stub();
    await copySecret('hunter2', 30);
    document.dispatchEvent(new Event('copy'));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(writeText).toHaveBeenCalledTimes(1);
  });
});
