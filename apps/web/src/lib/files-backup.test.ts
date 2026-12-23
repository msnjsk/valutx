import type { VaultKey } from '@vaultx/crypto';
import type { AttachmentRecord } from '@vaultx/validation';
import { createAccountKeys, emptyDraft, type ItemDraft, VaultStore } from '@vaultx/vault-client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { type Call, fakeFiles, fakeVault, refuse, stubServer } from '@/testing';
import { api } from './api';
import { backupContent, type BackupFile, createBackup, openBackup, planRestore } from './backup';
import { cleanName, downloadFile, readFiles, uploadFile } from './files';

let key: VaultKey;
let calls: Call[];
let files: ReturnType<typeof fakeFiles>;
const signal = new AbortController().signal;
const itemId = crypto.randomUUID();
beforeAll(async () => {
  stubServer({});
  const id = { userId: crypto.randomUUID(), vaultId: crypto.randomUUID(), keyVersion: 1 };
  key = (await createAccountKeys('any password', id)).vaultKey;
});
beforeEach(() => {
  files = fakeFiles();
  calls = stubServer(files.routes);
});
afterEach(() => vi.unstubAllGlobals());

/** Different in every segment, so that a wrong order is noticed. */
const content = (size: number) =>
  Uint8Array.from({ length: size }, (_, index) => (index * 31 + (index >> 12)) & 255);
const named = (bytes: Uint8Array<ArrayBuffer>, name: string) =>
  Object.assign(new Blob([bytes]), { name });
const whole = async (parts: BlobPart[]) => new Uint8Array(await new Blob(parts).arrayBuffer());
const upload = (size: number, name = 'contract.pdf') =>
  uploadFile(key, itemId, named(content(size), name), { signal });
const list = async () => readFiles(key, (await api.attachments()).attachments);
async function only() {
  const [file] = (await list()).files;
  if (!file) throw new Error('No file');
  return file;
}
const stored = () => {
  const [entry] = files.entries.values();
  if (!entry) throw new Error('Nothing stored');
  return entry;
};

describe('files', () => {
  it.each([0, 1, 2_500_000])('come back as they were, with %i bytes', async (size) => {
    const steps: number[] = [];
    await uploadFile(key, itemId, named(content(size), 'contract.pdf'), {
      signal,
      onProgress: (done) => steps.push(done),
    });
    expect(steps.at(-1)).toBe(1);
    const file = await only();
    expect(file).toMatchObject({ name: 'contract.pdf', size, itemId });
    expect(await whole(await downloadFile(key, file, { signal }))).toEqual(content(size));
  });

  it('show the server neither name nor content', async () => {
    const secret = 'the combination is 4711';
    const bytes = new TextEncoder().encode(secret);
    await uploadFile(key, itemId, named(bytes, 'safe.txt'), { signal });
    const sent = calls
      .map((call) => call.route + call.body + new TextDecoder('latin1').decode(call.bytes))
      .join();
    expect(calls.some((call) => call.bytes)).toBe(true);
    expect(sent).not.toContain('safe');
    expect(sent).not.toContain('combination');
  });

  it('are refused as a whole when one byte was changed or a part is missing', async () => {
    await upload(2_500_000);
    const file = await only();
    const { segments } = stored();
    const last = segments[2];
    if (!last) throw new Error('Too few segments');
    last[5] = (last[5] ?? 0) ^ 1;
    await expect(downloadFile(key, file, { signal })).rejects.toMatchObject({
      code: 'damaged-file',
    });
    last[5] = (last[5] ?? 0) ^ 1;
    const [first, second] = segments;
    if (!first || !second) throw new Error('Too few segments');
    segments[0] = second;
    segments[1] = first;
    await expect(downloadFile(key, file, { signal })).rejects.toMatchObject({
      code: 'damaged-file',
    });
  });

  it('are not shown at another item or with another size', async () => {
    await upload(10);
    const { record } = stored();
    const change = (patch: Partial<AttachmentRecord>) => readFiles(key, [{ ...record, ...patch }]);
    expect(await change({})).toMatchObject({ files: [{ size: 10 }], unreadable: 0 });
    const wrong = { files: [], unreadable: 1 };
    expect(await change({ itemId: crypto.randomUUID() })).toEqual(wrong);
    expect(await change({ size: record.size + 1 })).toEqual(wrong);
    expect(await change({ id: crypto.randomUUID() })).toEqual(wrong);
  });

  it('try again when the server is busy, and clean up when it refuses', async () => {
    let refusals = 0;
    files.onSegment = () => (refusals++ === 0 ? refuse(429, 'too_many_attempts') : undefined);
    await upload(10);
    expect((await list()).files).toHaveLength(1);
    expect(refusals).toBe(2);

    files.entries.clear();
    files.onSegment = () => refuse(413, 'storage_full');
    await expect(upload(10)).rejects.toMatchObject({ code: 'storage_full' });
    expect(files.entries.size).toBe(0);
  });

  it('get a name that cannot hide its ending or a folder', () => {
    expect(cleanName('invoice\u202Efdp.exe')).toBe('invoicefdp.exe');
    expect(cleanName('../../a\nb')).toBe('....ab');
    expect(cleanName(' \u200B ')).toBe('file');
  });
});

describe('backups', () => {
  let store: VaultStore;
  const PASSWORD = 'basket orbit mellow tunnel';
  const login: ItemDraft = {
    ...emptyDraft('login'),
    title: 'Example',
    values: { username: 'ada', password: 'first secret' },
  };
  const newStore = async () => {
    const server = fakeVault();
    stubServer(server.routes, files.routes);
    const created = new VaultStore(api, key, 1);
    await created.load();
    return created;
  };
  const vaultFile = (item: string, size: number): BackupFile => ({
    itemId: item,
    name: `file-${size}`,
    size,
    load: () => Promise.resolve([content(size)]),
  });
  async function fill() {
    store = await newStore();
    const [outer, inner, tag, item, gone] = Array.from({ length: 5 }, () => crypto.randomUUID());
    if (!outer || !inner || !tag || !item || !gone) throw new Error('Unreachable');
    await store.save([
      { op: 'put-folder', id: outer, content: { name: 'Work', parentId: null } },
      { op: 'put-folder', id: inner, content: { name: 'Servers', parentId: outer } },
      { op: 'put-tag', id: tag, content: { name: 'Important' } },
      { op: 'put-item', id: item, content: { ...login, folderId: inner, tagIds: [tag] } },
      { op: 'put-item', id: gone, content: { ...login, title: 'Old' } },
    ]);
    await store.save([
      {
        op: 'put-item',
        id: item,
        content: {
          ...login,
          folderId: inner,
          tagIds: [tag],
          values: { password: 'second secret' },
        },
        oldPassword: 'first secret',
        history: ['zero', 'one'].map((password, day) => ({
          password,
          replacedAt: `2026-01-0${day + 1}T00:00:00.000Z`,
        })),
      },
      { op: 'trash-item', id: gone },
    ]);
    return { item, gone };
  }
  async function backUp(from: BackupFile[]) {
    const list = backupContent(store.snapshot(), await store.allHistory(), from);
    return { list, bytes: await whole(await createBackup(PASSWORD, list, from)) };
  }

  it('hold everything, open with the password only, and show nothing without it', async () => {
    const { item } = await fill();
    // Larger than a segment, empty, and small: borders of files and segments never meet.
    const sizes = [1_500_000, 0, 7];
    const { list, bytes } = await backUp(sizes.map((size) => vaultFile(item, size)));
    expect(list.items.find(({ id }) => id === item)?.history).toMatchObject([
      { password: 'zero' },
      { password: 'one' },
      { password: 'first secret' },
    ]);
    const text = new TextDecoder('latin1').decode(bytes);
    for (const word of ['Example', 'secret', 'Servers', 'file-7']) expect(text).not.toContain(word);

    const opened = await openBackup(new Blob([bytes]), PASSWORD);
    expect(opened.content).toEqual(list);
    const read = [];
    for await (const file of opened.files()) read.push(file.bytes);
    expect(read).toEqual(sizes.map(content));

    await expect(openBackup(new Blob([bytes]), `${PASSWORD}!`)).rejects.toMatchObject({
      code: 'decryption-failed',
    });
  });

  it('are refused as a whole when they were changed', async () => {
    const { item } = await fill();
    const { bytes } = await backUp([vaultFile(item, 1_500_000)]);
    const open = (data: Uint8Array<ArrayBuffer>) => openBackup(new Blob([data]), PASSWORD);
    const changed = (at: number) => {
      const copy = bytes.slice();
      copy[at] = (copy[at] ?? 0) ^ 1;
      return copy;
    };
    await expect(open(changed(0))).rejects.toMatchObject({ code: 'no-backup' });
    await expect(open(changed(8))).rejects.toMatchObject({ code: 'newer-backup' });
    // Another profile, salt, id or wrapped key: the password no longer fits.
    for (const at of [10, 30, 100]) {
      await expect(open(changed(at))).rejects.toMatchObject({ code: 'decryption-failed' });
    }
    await expect(open(changed(bytes.length - 1))).rejects.toMatchObject({ code: 'damaged-file' });
    await expect(open(bytes.slice(0, -1))).rejects.toMatchObject({ code: 'damaged-file' });
    // Cut exactly between two segments.
    await expect(open(bytes.slice(0, 168 + 1024 * 1024))).rejects.toMatchObject({
      code: 'damaged-file',
    });
    await expect(open(bytes.slice(0, 50))).rejects.toMatchObject({ code: 'no-backup' });
  });

  it('are added to another vault with new ids, once', async () => {
    const { item, gone } = await fill();
    const list = backupContent(store.snapshot(), await store.allHistory(), []);
    const changedAt = list.items.find(({ id }) => id === item)?.content.passwordChangedAt;
    store = await newStore();
    const plan = planRestore(store.snapshot(), list, false);
    expect(plan).toMatchObject({ added: 1, present: 0, trashed: 1 });
    expect(plan.itemIds.get(item)).not.toBe(item);
    expect(plan.itemIds.has(gone)).toBe(false);
    await store.save(plan.edits);

    const { items, folders, tags } = store.snapshot();
    const [restored] = items.values();
    expect(restored?.content.values).toEqual({ password: 'second secret' });
    expect(restored?.content.passwordChangedAt).toBe(changedAt);
    const folder = folders.get(restored?.content.folderId ?? '');
    expect(folder?.content.name).toBe('Servers');
    expect(folders.get(folder?.content.parentId ?? '')?.content.name).toBe('Work');
    expect(tags.get(restored?.content.tagIds[0] ?? '')?.content.name).toBe('Important');
    const history = await store.allHistory();
    expect(history.get(restored?.id ?? '')).toMatchObject([
      { password: 'zero' },
      { password: 'one' },
      { password: 'first secret' },
    ]);

    const again = planRestore(store.snapshot(), list, true);
    // Only what was left out before.
    expect(again).toMatchObject({ added: 1, present: 1, trashed: 0 });
    expect(again.edits).toHaveLength(1);
  });
});
