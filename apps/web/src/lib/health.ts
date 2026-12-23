/** What the security centre reports. Everything here is computed on this device from the open vault. */
import { passwordFieldOf } from '@vaultx/validation';
import { accountOf, SORTS, webAddress, websiteOf } from './items';
import type { VaultItem } from './vault-store';

/** Most urgent first. */
export const PROBLEMS = [
  'breached',
  'weak',
  'reused',
  'insecure-url',
  'duplicate',
  'old',
  'no-password',
  'no-username',
] as const;
export type Problem = (typeof PROBLEMS)[number];

/** Estimated guesses as a power of ten. A random password needs about 10 characters for it. */
export const WEAK_BELOW_LOG10 = 10;
export const OLD_AFTER_DAYS = 365;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Points of a password with this problem. The worst one counts; without any it is 100. */
const POINTS: Partial<Record<Problem, number>> = { breached: 0, weak: 0, reused: 40, old: 80 };

export interface HealthReport {
  passwords: number;
  strong: number;
  /** 0 to 100, or null without a password. */
  score: number | null;
  /** Items that belong together share a group: the same password, or the same account. */
  groups: Record<Problem, VaultItem[][]>;
  byItem: ReadonlyMap<string, readonly Problem[]>;
}

/** Undefined for item types without a password and for empty fields. */
export function passwordOf({ content }: VaultItem): string | undefined {
  const field = passwordFieldOf(content.type);
  return field && content.values[field];
}
/** For items from before the date was kept, the last change: the password is at least that old. */
export const passwordSince = ({ content }: VaultItem) =>
  content.passwordChangedAt ?? content.modifiedAt;

/** What somebody who attacks this account would try first. */
export function guessableWords(item: VaultItem): string[] {
  const { title, values } = item.content;
  const texts = [title, websiteOf(item), values['username'], values['email'], values['network']];
  const words = texts.flatMap((text) => (text ? [text, ...text.split(/[\s@._+-]+/)] : []));
  return [...new Set(words.map((word) => word.toLowerCase()))].filter((word) => word.length > 2);
}

const LOOPBACK = /^(localhost|127(\.\d+){3}|\[::1\])$/;
const isInsecure = (text: string | undefined) => {
  const url = webAddress(text);
  return url?.protocol === 'http:' && !LOOPBACK.test(url.hostname);
};

function groupBy(items: VaultItem[], keyOf: (item: VaultItem) => string | undefined) {
  const groups = new Map<string, VaultItem[]>();
  for (const item of items) {
    const key = keyOf(item);
    if (key === undefined) continue;
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  return [...groups.values()];
}

export function analyse(
  all: Iterable<VaultItem>,
  input: {
    /** Estimated guesses of the password of an item, as a power of ten. */
    strength: (item: VaultItem) => number;
    /** How often a password was found in leaks. Undefined if it was not checked. */
    leaks: (password: string) => number | undefined;
    now?: number;
  },
): HealthReport {
  const items = [...all].filter(({ trashedAt }) => !trashedAt).sort(SORTS.name.compare);
  const withPassword = items.filter(passwordOf);
  const logins = items.filter(({ content }) => content.type === 'login');
  const oldest = (input.now ?? Date.now()) - OLD_AFTER_DAYS * DAY_MS;

  /** The same account saved twice is a duplicate, not a password used in two places. */
  const accountKey = (item: VaultItem) => {
    const [site, account] = [websiteOf(item), accountOf(item).toLowerCase()];
    return site && account ? `${site}\n${account}` : undefined;
  };
  const single = (found: VaultItem[]) => (found.length > 0 ? [found] : []);
  const groups: HealthReport['groups'] = {
    breached: single(withPassword.filter((item) => (input.leaks(passwordOf(item) ?? '') ?? 0) > 0)),
    weak: single(withPassword.filter((item) => input.strength(item) < WEAK_BELOW_LOG10)),
    reused: groupBy(withPassword, passwordOf).filter(
      (group) => new Set(group.map((item) => accountKey(item) ?? item.id)).size > 1,
    ),
    'insecure-url': single(
      items.filter(({ content: { values } }) =>
        [values['url'], values['endpoint']].some(isInsecure),
      ),
    ),
    duplicate: groupBy(logins, accountKey).filter((group) => group.length > 1),
    old: single(withPassword.filter((item) => Date.parse(passwordSince(item)) < oldest)),
    'no-password': single(logins.filter((item) => !passwordOf(item))),
    'no-username': single(logins.filter((item) => !accountOf(item))),
  };

  const byItem = new Map<string, Problem[]>();
  for (const problem of PROBLEMS) {
    for (const { id } of groups[problem].flat()) {
      byItem.set(id, [...(byItem.get(id) ?? []), problem]);
    }
  }
  const has = ({ id }: VaultItem, problem: Problem) => byItem.get(id)?.includes(problem) ?? false;
  const points = withPassword.map((item) =>
    Math.min(100, ...(byItem.get(item.id) ?? []).map((problem) => POINTS[problem] ?? 100)),
  );
  const total = points.reduce((sum, value) => sum + value, 0);
  return {
    passwords: withPassword.length,
    strong: withPassword.filter((item) => !has(item, 'weak') && !has(item, 'breached')).length,
    // Rounded down, so that 100 means that nothing is left to do.
    score: points.length > 0 ? Math.floor(total / points.length) : null,
    groups,
    byItem,
  };
}

export const countOf = (report: HealthReport, problem: Problem) =>
  report.groups[problem].flat().length;
