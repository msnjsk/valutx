/**
 * Compares passwords with known leaks. Only the first five digits of a fingerprint are sent; the
 * comparison happens here. docs/security/THREAT_MODEL.md, T31.
 */
import { ApiError } from '@vaultx/api-client';
import { breachFingerprint } from '@vaultx/crypto';
import { MAX_BREACH_PREFIXES } from '@vaultx/validation';
import { api } from './api';

const MAX_WAIT_SECONDS = 60;

async function ranges(prefixes: string[], signal: AbortSignal) {
  try {
    return await api.breachRanges(prefixes);
  } catch (error) {
    const seconds = error instanceof ApiError && error.status === 429 && error.retryAfterSeconds;
    if (!seconds || seconds > MAX_WAIT_SECONDS) throw error;
    await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
    signal.throwIfAborted();
    return api.breachRanges(prefixes);
  }
}

/** Reports each finished part: how often each password was found, 0 for never. */
export async function checkBreaches(
  passwords: Iterable<string>,
  onResult: (found: ReadonlyMap<string, number>) => void,
  signal: AbortSignal,
): Promise<void> {
  const byPrefix = new Map<string, { password: string; suffix: string }[]>();
  for (const password of new Set(passwords)) {
    const { prefix, suffix } = await breachFingerprint(password);
    byPrefix.set(prefix, [...(byPrefix.get(prefix) ?? []), { password, suffix }]);
  }
  // Sorted, so that the order says nothing about the items.
  const prefixes = [...byPrefix.keys()].sort();
  for (let start = 0; start < prefixes.length; start += MAX_BREACH_PREFIXES) {
    signal.throwIfAborted();
    const part = prefixes.slice(start, start + MAX_BREACH_PREFIXES);
    const answer = new Map(
      (await ranges(part, signal)).map(({ prefix, entries }) => [prefix, entries]),
    );
    signal.throwIfAborted();
    const found = new Map<string, number>();
    for (const prefix of part) {
      const entries = answer.get(prefix);
      // A missing list must not look like "not found".
      if (!entries) throw new Error('Incomplete answer');
      const counts = new Map(entries.map((entry) => [entry.slice(0, 35), Number(entry.slice(36))]));
      for (const { password, suffix } of byPrefix.get(prefix) ?? []) {
        found.set(password, counts.get(suffix) ?? 0);
      }
    }
    onResult(found);
  }
}
