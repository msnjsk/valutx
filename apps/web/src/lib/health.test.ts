import { describe, expect, it } from 'vitest';
import { recommendations } from './advice';
import { analyse, guessableWords, type HealthReport, passwordOf, type Problem } from './health';
import { emptyDraft } from './items';
import { guessesLog10 } from './password-strength';
import type { ItemDraft, VaultItem } from './vault-store';

const now = Date.parse('2026-12-23T00:00:00Z');
const daysAgo = (days: number) => new Date(now - days * 86_400_000).toISOString();
const GOOD = ['q7Vw!x2LpR9#sT', 'mK4$zu8WnE6&hB', 'cJ3?yd5TgF1+vN'] as const;

function item(
  title: string,
  values: ItemDraft['values'],
  extra: {
    type?: ItemDraft['type'];
    changed?: string;
    modified?: string;
    trashed?: boolean;
  } = {},
): VaultItem {
  const { type = 'login', changed, modified = daysAgo(1), trashed } = extra;
  const content = {
    ...emptyDraft(type),
    title,
    values,
    schemaVersion: 1 as const,
    modifiedAt: modified,
    ...(changed ? { passwordChangedAt: changed } : {}),
  };
  return {
    id: title,
    revision: 1,
    createdAt: modified,
    trashedAt: trashed ? modified : null,
    content,
  };
}
const report = (items: VaultItem[], leaked: Record<string, number> = {}) =>
  analyse(items, {
    strength: (entry) => guessesLog10(passwordOf(entry) ?? '', guessableWords(entry)),
    leaks: (password) => leaked[password],
    now,
  });
const titles = ({ groups }: HealthReport, problem: Problem) =>
  groups[problem].map((group) => group.map(({ content }) => content.title));

const login = (title: string, password: string, extra: ItemDraft['values'] = {}) =>
  item(title, { url: `${title}.example`, username: 'ada', password, ...extra });

describe('password checks', () => {
  it('finds nothing in good, different passwords', () => {
    const result = report(GOOD.map((password, index) => login(`site${index}`, password)));
    expect(result).toMatchObject({ passwords: 3, strong: 3, score: 100 });
    expect(result.byItem.size).toBe(0);
  });

  it('finds weak ones, also those made from the item itself', () => {
    const zebra = item('Zebrafinch', {
      username: 'marmaduke77',
      password: 'marmaduke77Zebrafinch',
    });
    const result = report([login('a', 'sunshine1'), login('b', GOOD[0]), zebra]);
    expect(titles(result, 'weak')).toEqual([['a', 'Zebrafinch']]);
    expect(result).toMatchObject({ passwords: 3, strong: 1, score: 33 });
  });

  it('groups the same password, also across categories', () => {
    const wifi = item('Home', { network: 'attic', password: GOOD[0] }, { type: 'wifi' });
    const result = report([login('a', GOOD[0]), login('b', GOOD[1]), wifi]);
    expect(titles(result, 'reused')).toEqual([['a', 'Home']]);
    expect(result.score).toBe(60);
  });

  it('calls the same account saved twice a duplicate, not reuse', () => {
    const [url, username] = ['https://www.shop.example/login', 'ada'];
    const same = [
      item('one', { url, username, password: GOOD[0] }),
      item('two', { url: 'shop.example', username: 'ADA', password: GOOD[0] }),
      item('three', { url, username: 'bob', password: GOOD[1] }),
    ];
    expect(titles(report(same), 'duplicate')).toEqual([['one', 'two']]);
    expect(titles(report(same), 'reused')).toEqual([]);
  });

  it('knows the age of the password, not of the last edit', () => {
    const result = report([
      item('old', { username: 'a', password: GOOD[0] }, { changed: daysAgo(400) }),
      item('new', { username: 'a', password: GOOD[1] }, { changed: daysAgo(300) }),
      item('unknown', { username: 'a', password: GOOD[2] }, { modified: daysAgo(500) }),
    ]);
    expect(titles(result, 'old')).toEqual([['old', 'unknown']]);
    expect(result.score).toBe(86);
  });

  it('counts leaked passwords as 0 and strong ones that leaked as not strong', () => {
    const result = report([login('a', GOOD[0]), login('b', GOOD[1])], {
      [GOOD[0]]: 3,
      [GOOD[1]]: 0,
    });
    expect(titles(result, 'breached')).toEqual([['a']]);
    expect(result).toMatchObject({ strong: 1, score: 50 });
  });
});

it('finds missing details and addresses without encryption', () => {
  const result = report([
    item('empty', { url: 'https://a.example' }),
    item('plain', { url: 'http://b.example', username: 'ada', password: GOOD[0] }),
    item('local', { url: 'http://127.0.0.1:3000', email: 'a@b.example', password: GOOD[1] }),
    item('api', { endpoint: 'http://api.example' }, { type: 'api-credential' }),
    item('note', {}, { type: 'secure-note' }),
  ]);
  expect(titles(result, 'no-password')).toEqual([['empty']]);
  expect(titles(result, 'no-username')).toEqual([['empty']]);
  expect(titles(result, 'insecure-url')).toEqual([['api', 'plain']]);
});

it('ignores the trash and gives no score without passwords', () => {
  const trashed = item('gone', { password: 'a' }, { trashed: true });
  expect(report([trashed])).toMatchObject({ passwords: 0, score: null });
  expect(report([trashed]).byItem.size).toBe(0);
});

it('recommends the urgent things first', () => {
  const session = { twoFactorEnabled: false, recoveryKeyCreatedAt: null };
  const result = report([login('a', 'sunshine1'), item('b', { username: 'x' })]);
  expect(recommendations(result, session).map(({ id }) => id)).toEqual([
    'weak',
    'recovery-key',
    'two-factor',
    'no-password',
  ]);
  const safe = { twoFactorEnabled: true, recoveryKeyCreatedAt: daysAgo(1) };
  expect(recommendations(report([login('a', GOOD[0])]), safe)).toEqual([]);
});
