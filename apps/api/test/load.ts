/* eslint-disable no-console -- prints its measurements */
/**
 * How fast the API answers with a large vault and many clients. Not part of the normal tests: numbers
 * depend on the machine. The bounds are wide and only catch a change of order of magnitude.
 * Run: pnpm --filter @vaultx/api test:load
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { vaultPageSchema } from '@vaultx/validation';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { type Api, random, startApi } from './harness.js';

// A vault holds at most 10,000 (VAULT_LIMITS); some are added later.
const ITEMS = 9_800;
const MIB = 1024 * 1024;
let api: Api;
let owner: Awaited<ReturnType<Api['register']>>;
beforeAll(async () => {
  api = await startApi({ RATE_LIMIT_PER_MINUTE: '100000', LOG_LEVEL: 'error' });
  owner = await api.register();
}, 60_000);
afterAll(() => api.stop(), 60_000);

const envelope = (length: number) =>
  Buffer.concat([Buffer.from([1, 1]), randomBytes(length - 2)]).toString('base64url');
const newItem = () => ({
  op: 'put-item',
  id: randomUUID(),
  expectedRevision: 0,
  ciphertext: envelope(600),
  folderId: null,
  tagIds: [],
});
const send = (changes: object[], { browser } = owner) =>
  browser.post('/vault/changes', { keyVersion: 1, changes });

/** Runs `work` in `lanes` parallel lines and prints how long single calls took. */
async function measure(name: string, count: number, lanes: number, work: () => Promise<unknown>) {
  const times: number[] = [];
  let left = count;
  const start = performance.now();
  await Promise.all(
    Array.from({ length: lanes }, async () => {
      while (left > 0) {
        left -= 1;
        const from = performance.now();
        await work();
        times.push(performance.now() - from);
      }
    }),
  );
  const total = performance.now() - start;
  times.sort((a, b) => a - b);
  const at = (part: number) => Math.round(times[Math.ceil(times.length * part) - 1] ?? 0);
  const rate = Math.round((count / total) * 1000);
  console.log(
    `${name}: ${count} calls, ${lanes} at once: median ${at(0.5)} ms, 95 % ${at(0.95)} ms, ` +
      `slowest ${at(1)} ms, ${rate}/s, ${Math.round(total)} ms in all`,
  );
  return { median: at(0.5), p95: at(0.95), total };
}
async function readAll(since = 0) {
  let [next, count, more] = [since, 0, true];
  while (more) {
    const reply = await owner.browser.get(`/vault/changes?since=${next}`);
    const page = vaultPageSchema.parse(reply.body);
    count += page.records.length;
    [next, more] = [page.revision, page.more];
  }
  return { next, count };
}

it(`stores and reads ${ITEMS} items`, { timeout: 180_000 }, async () => {
  await measure('Save 100 new items', ITEMS / 100, 1, async () => {
    const reply = await send(Array.from({ length: 100 }, newItem));
    expect(reply.status).toBe(200);
  });
  const read = await measure('Read the whole vault', 3, 1, async () => {
    expect((await readAll()).count).toBe(ITEMS);
  });
  expect(read.median).toBeLessThan(20_000);
  const { next } = await readAll();
  const poll = await measure('Ask for news, none there', 500, 20, async () => {
    expect((await owner.browser.get(`/vault/changes?since=${next}`)).status).toBe(200);
  });
  expect(poll.p95).toBeLessThan(2_000);
  const save = await measure('Save one item in the large vault', 100, 1, async () => {
    expect((await send([newItem()])).status).toBe(200);
  });
  expect(save.p95).toBeLessThan(1_000);
});

it('serves many accounts at once', { timeout: 180_000 }, async () => {
  const accounts = await Promise.all(Array.from({ length: 20 }, () => api.register()));
  let turn = 0;
  const someone = () => accounts[(turn += 1) % accounts.length] as typeof owner;
  const save = await measure('Save one item, 20 accounts', 400, 20, async () => {
    expect((await send([newItem()], someone())).status).toBe(200);
  });
  expect(save.p95).toBeLessThan(3_000);
  await measure('Sign in, 20 accounts', 100, 10, async () => {
    const { email, proof } = someone();
    const browser = new api.Browser();
    expect((await browser.post('/auth/login', { email, ...proof })).status).toBe(200);
  });
});

it('stores and reads a file of 50 MiB', { timeout: 180_000 }, async () => {
  const entry = newItem();
  await send([entry]);
  const id = randomUUID();
  const size = 50 * MIB;
  const file = { id, itemId: entry.id, keyVersion: 1, metadata: envelope(300), size };
  const start = { ...file, wrappedFileKey: random(126) };
  expect((await owner.browser.post('/vault/attachments', start)).status).toBe(204);
  const part = randomBytes(MIB);
  let index = 0;
  const memory = process.memoryUsage().rss;
  await measure('Send 1 MiB of a file', 50, 1, async () => {
    const path = `/vault/attachments/${id}/segments/${index++}`;
    expect((await owner.browser.send('PUT', path, part)).status).toBe(204);
  });
  expect((await owner.browser.post(`/vault/attachments/${id}/complete`)).status).toBe(204);
  index = 0;
  await measure('Read 1 MiB of a file', 50, 1, async () => {
    const reply = await owner.browser.get(`/vault/attachments/${id}/segments/${index++}`);
    expect(reply.bytes.length).toBe(MIB);
  });
  console.log(`Memory: ${Math.round((process.memoryUsage().rss - memory) / MIB)} MiB more`);
});
