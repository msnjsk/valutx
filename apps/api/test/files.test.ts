import { randomBytes, randomUUID } from 'node:crypto';
import { readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { attachmentsSchema, UPLOAD_SEGMENT_BYTES } from '@vaultx/validation';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FilesService } from '../src/files/files.service.js';
import { VaultService } from '../src/vault/vault.service.js';
import { type Api, codeOf, random, startApi } from './harness.js';

const MIB = 1024 * 1024;
const DAY = 24 * 60 * 60 * 1000;
let api: Api;
beforeAll(async () => {
  api = await startApi({
    RATE_LIMIT_PER_MINUTE: '1000',
    ATTACHMENT_MAX_MB: '3',
    ATTACHMENT_QUOTA_MB: '4',
  });
});
afterAll(() => api.stop());

type Browser = Awaited<ReturnType<Api['register']>>['browser'];
const envelope = (length: number) =>
  Buffer.concat([Buffer.from([1, 1]), randomBytes(length - 2)]).toString('base64url');

async function accountWithItem() {
  const { browser } = await api.register();
  const itemId = await newItem(browser);
  return { browser, itemId };
}
async function newItem(browser: Browser) {
  const id = randomUUID();
  const change = {
    op: 'put-item',
    id,
    expectedRevision: 0,
    ciphertext: envelope(150),
    folderId: null,
    tagIds: [],
  };
  const reply = await browser.post('/vault/changes', { keyVersion: 1, changes: [change] });
  expect(reply.status).toBe(200);
  return id;
}
const announce = (itemId: string, size: number, extra: object = {}) => ({
  id: randomUUID(),
  itemId,
  keyVersion: 1,
  metadata: envelope(300),
  wrappedFileKey: random(126),
  size,
  ...extra,
});
const path = (id: string, index: number) => `/vault/attachments/${id}/segments/${index}`;
const list = async (browser: Browser) =>
  attachmentsSchema.parse((await browser.get('/vault/attachments')).body);

async function upload(browser: Browser, itemId: string, data: Buffer) {
  const file = announce(itemId, data.length);
  expect((await browser.post('/vault/attachments', file)).status).toBe(204);
  for (let at = 0; at * UPLOAD_SEGMENT_BYTES < data.length; at += 1) {
    const part = data.subarray(at * UPLOAD_SEGMENT_BYTES, (at + 1) * UPLOAD_SEGMENT_BYTES);
    expect((await browser.send('PUT', path(file.id, at), part)).status).toBe(204);
  }
  expect((await browser.post(`/vault/attachments/${file.id}/complete`)).status).toBe(204);
  return file;
}
const onDisk = async () =>
  (await readdir(api.filesDir, { recursive: true })).filter((name) => /[0-9a-f-]{36}$/.test(name));

describe('uploading and reading', () => {
  it('returns exactly the bytes that were sent, in segments', async () => {
    const { browser, itemId } = await accountWithItem();
    const data = randomBytes(2 * MIB + 77);
    const file = await upload(browser, itemId, data);
    const { attachments, usedBytes, quotaBytes, maxFileBytes } = await list(browser);
    expect(attachments).toEqual([{ ...file, createdAt: expect.any(String) as string }]);
    expect({ usedBytes, quotaBytes, maxFileBytes }).toEqual({
      usedBytes: data.length,
      quotaBytes: 4 * MIB,
      maxFileBytes: 3 * MIB,
    });
    const parts = await Promise.all([0, 1, 2].map((index) => browser.get(path(file.id, index))));
    expect(Buffer.concat(parts.map(({ bytes }) => bytes)).equals(data)).toBe(true);
    expect(parts[0]?.headers.get('content-type')).toBe('application/octet-stream');
    expect(parts[0]?.headers.get('x-content-type-options')).toBe('nosniff');
    expect((await browser.get(path(file.id, 3))).status).toBe(404);
  });

  it('accepts a segment again, but none out of order, of a wrong length or after the end', async () => {
    const { browser, itemId } = await accountWithItem();
    const data = randomBytes(MIB + 100);
    const file = announce(itemId, data.length);
    await browser.post('/vault/attachments', file);
    const [first, last] = [data.subarray(0, MIB), data.subarray(MIB)];
    expect(codeOf(await browser.send('PUT', path(file.id, 1), last))).toBe('outdated');
    expect((await browser.send('PUT', path(file.id, 0), first.subarray(1))).status).toBe(400);
    expect((await browser.send('PUT', path(file.id, 0), { not: 'bytes' })).status).toBe(400);
    expect((await browser.send('PUT', path(file.id, 0), first)).status).toBe(204);
    expect(codeOf(await browser.post(`/vault/attachments/${file.id}/complete`))).toBe('outdated');
    expect((await browser.send('PUT', path(file.id, 1), randomBytes(100))).status).toBe(204);
    expect((await browser.send('PUT', path(file.id, 1), last)).status).toBe(204);
    expect((await browser.send('PUT', path(file.id, 2), last)).status).toBe(400);
    // Not visible and not readable before the end.
    expect((await list(browser)).attachments).toEqual([]);
    expect((await browser.get(path(file.id, 0))).status).toBe(404);
    expect((await browser.post(`/vault/attachments/${file.id}/complete`)).status).toBe(204);
    expect((await browser.get(path(file.id, 1))).bytes.equals(last)).toBe(true);
    expect((await browser.send('PUT', path(file.id, 1), last)).status).toBe(404);
  });

  it('keeps to the limits, also for unfinished uploads and parallel ones', async () => {
    const { browser, itemId } = await accountWithItem();
    const create = (size: number, extra?: object) =>
      browser.post('/vault/attachments', announce(itemId, size, extra));
    expect(codeOf(await create(3 * MIB + 1))).toBe('file_too_large');
    expect(codeOf(await create(100, { itemId: randomUUID() }))).toBe('outdated');
    expect(codeOf(await create(100, { keyVersion: 2 }))).toBe('outdated');
    const replies = await Promise.all([create(3 * MIB), create(3 * MIB), create(3 * MIB)]);
    expect(replies.map(({ status }) => status).sort()).toEqual([204, 409, 409]);
    expect((await list(browser)).usedBytes).toBe(3 * MIB);
    const more = await Promise.all(Array.from({ length: 20 }, () => create(100)));
    expect(more.filter(({ status }) => status === 204)).toHaveLength(19);
  });
});

describe('access', () => {
  it('gives nobody else anything, not even whether the file exists', async () => {
    const { browser, itemId } = await accountWithItem();
    const file = await upload(browser, itemId, randomBytes(100));
    const other = await accountWithItem();
    expect((await list(other.browser)).attachments).toEqual([]);
    for (const id of [file.id, randomUUID()]) {
      const replies = [
        await other.browser.get(path(id, 0)),
        await other.browser.send('PUT', path(id, 0), randomBytes(100)),
        await other.browser.post(`/vault/attachments/${id}/complete`),
        await other.browser.send('DELETE', `/vault/attachments/${id}`),
      ];
      expect(replies.map(({ status }) => status)).toEqual([404, 404, 404, 404]);
    }
    // Into an item of somebody else, and over an existing id.
    const foreign = await other.browser.post('/vault/attachments', announce(itemId, 100));
    expect(codeOf(foreign)).toBe('outdated');
    const same = announce(other.itemId, 100, { id: file.id });
    expect(codeOf(await other.browser.post('/vault/attachments', same))).toBe('outdated');
    expect((await browser.get(path(file.id, 0))).status).toBe(200);
    const stranger = new api.Browser();
    expect((await stranger.get('/vault/attachments')).status).toBe(401);
    expect((await stranger.get(path(file.id, 0))).status).toBe(401);
  });

  it('writes no name, content or key into the logs', async () => {
    const { browser, itemId } = await accountWithItem();
    const file = await upload(browser, itemId, Buffer.from('a'.repeat(200)));
    const text = api.logs.join('');
    expect(text).toContain(file.id);
    expect(text).not.toContain(file.metadata);
    expect(text).not.toContain(file.wrappedFileKey);
    expect(text).not.toContain('aaaaaaaa');
  });
});

describe('deleting', () => {
  it('removes the bytes from the disk and frees the space', async () => {
    const { browser, itemId } = await accountWithItem();
    const file = await upload(browser, itemId, randomBytes(500));
    const row = await api.db.attachment.findUniqueOrThrow({ where: { id: file.id } });
    expect(await onDisk()).toContain(join(row.storageKey.slice(0, 2), row.storageKey));
    expect((await browser.send('DELETE', `/vault/attachments/${file.id}`)).status).toBe(204);
    expect((await onDisk()).some((name) => name.endsWith(row.storageKey))).toBe(false);
    expect((await list(browser)).usedBytes).toBe(0);
  });

  it('happens together with the item, when that is deleted for good or by the cleanup', async () => {
    const { browser, itemId } = await accountWithItem();
    const later = await newItem(browser);
    const files = [
      await upload(browser, itemId, randomBytes(500)),
      await upload(browser, later, randomBytes(500)),
    ];
    const ids = files.map(({ id }) => id);
    const rows = await api.db.attachment.findMany({ where: { id: { in: ids } } });
    const keys = rows.map(({ storageKey }) => storageKey);
    const left = async () =>
      (await onDisk()).filter((name) => keys.some((key) => name.endsWith(key))).length;
    const act = (op: string, id: string, expectedRevision: number) =>
      browser.post('/vault/changes', { keyVersion: 1, changes: [{ op, id, expectedRevision }] });
    // In the trash, files stay.
    await act('trash-item', itemId, 1);
    await act('trash-item', later, 2);
    expect(await left()).toBe(2);
    expect((await act('purge-item', itemId, 3)).status).toBe(200);
    expect(await left()).toBe(1);
    await api.app.get(VaultService).purgeExpired(Date.now() + 31 * DAY);
    expect(await left()).toBe(0);
    expect((await list(browser)).attachments).toEqual([]);
  });

  it('happens to uploads that nobody finished', async () => {
    const { browser, itemId } = await accountWithItem();
    const file = announce(itemId, 100);
    await browser.post('/vault/attachments', file);
    await browser.send('PUT', path(file.id, 0), randomBytes(100));
    const done = await upload(browser, itemId, randomBytes(100));
    const service = api.app.get(FilesService);
    await service.removeStale();
    expect((await list(browser)).usedBytes).toBe(200);
    await service.removeStale(Date.now() + DAY + 1000);
    expect((await list(browser)).usedBytes).toBe(100);
    expect((await browser.get(path(done.id, 0))).status).toBe(200);
  });

  it('answers clearly if the disk has lost a file', async () => {
    const { browser, itemId } = await accountWithItem();
    const file = await upload(browser, itemId, randomBytes(100));
    const { storageKey } = await api.db.attachment.findUniqueOrThrow({ where: { id: file.id } });
    await rm(join(api.filesDir, storageKey.slice(0, 2), storageKey));
    expect((await browser.get(path(file.id, 0))).status).toBe(404);
    expect((await browser.send('DELETE', `/vault/attachments/${file.id}`)).status).toBe(204);
  });
});
