import { afterEach, expect, it, vi } from 'vitest';
import { breachFingerprint } from '@vaultx/crypto';
import { type Call, refuse, stubServer } from '@/testing';
import { checkBreaches } from './breaches';

afterEach(() => vi.unstubAllGlobals());
const signal = new AbortController().signal;
const ROUTE = 'POST /breaches/ranges';
const PADDING = `${'0'.repeat(35)}:0`;
const prefixesOf = (body: string) => (JSON.parse(body) as { prefixes: string[] }).prefixes;

async function check(passwords: string[], calls: Call[] = []) {
  const found = new Map<string, number>();
  await checkBreaches(passwords, (part) => part.forEach((n, key) => found.set(key, n)), signal);
  return { found, calls };
}

it('finds leaked passwords and sends five digits, sorted, and nothing else', async () => {
  const passwords = ['password', 'q7Vw!x2LpR9#sT', 'password', 'violet anchor'];
  const prints = await Promise.all(passwords.map(breachFingerprint));
  const leaked = prints[0]?.suffix;
  const calls = stubServer({
    [ROUTE]: (body) => ({
      json: {
        ranges: prefixesOf(body).map((prefix) => ({ prefix, entries: [PADDING, `${leaked}:42`] })),
      },
    }),
  });
  const { found } = await check(passwords);
  expect([...found].sort()).toEqual([
    ['password', 42],
    ['q7Vw!x2LpR9#sT', 0],
    ['violet anchor', 0],
  ]);
  const prefixes = [...new Set(prints.map(({ prefix }) => prefix))].sort();
  expect(calls).toEqual([{ route: ROUTE, body: JSON.stringify({ prefixes }) }]);
  for (const { suffix } of prints) expect(JSON.stringify(calls)).not.toContain(suffix);
});

it('does not take padding for a leak', async () => {
  const { suffix } = await breachFingerprint('rare');
  stubServer({
    [ROUTE]: (body) => ({
      json: { ranges: prefixesOf(body).map((prefix) => ({ prefix, entries: [`${suffix}:0`] })) },
    }),
  });
  expect((await check(['rare'])).found.get('rare')).toBe(0);
});

it('asks in parts', async () => {
  const calls = stubServer({
    [ROUTE]: (body) => ({
      json: { ranges: prefixesOf(body).map((prefix) => ({ prefix, entries: [PADDING] })) },
    }),
  });
  const passwords = Array.from({ length: 24 }, (_, index) => `password ${index}`);
  expect((await check(passwords)).found.size).toBe(24);
  expect(calls.map(({ body }) => prefixesOf(body).length)).toEqual([10, 10, 4]);
});

it.each([
  ['a missing list', { json: { ranges: [] } }],
  ['a list for another prefix', { json: { ranges: [{ prefix: '00000', entries: [PADDING] }] } }],
  ['something else', { json: { ranges: [{ prefix: '5BAA6', entries: ['<html>'] }] } }],
  ['an error', refuse(503, 'breach_check_unavailable')],
])('never reports "not found" for %s', async (_, answer) => {
  stubServer({ [ROUTE]: () => answer });
  const onResult = vi.fn();
  await expect(checkBreaches(['password'], onResult, signal)).rejects.toThrow();
  expect(onResult).not.toHaveBeenCalled();
});

it('stops when the vault is locked', async () => {
  const controller = new AbortController();
  const calls = stubServer({
    [ROUTE]: (body) => {
      controller.abort();
      return {
        json: { ranges: prefixesOf(body).map((prefix) => ({ prefix, entries: [PADDING] })) },
      };
    },
  });
  const passwords = Array.from({ length: 24 }, (_, index) => `password ${index}`);
  const onResult = vi.fn();
  await expect(checkBreaches(passwords, onResult, controller.signal)).rejects.toThrow();
  expect(calls).toHaveLength(1);
  expect(onResult).not.toHaveBeenCalled();
});
