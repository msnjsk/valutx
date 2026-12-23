'use client';
import {
  createContext,
  type ReactNode,
  use,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { checkBreaches } from './breaches';
import { analyse, guessableWords, type HealthReport, passwordOf } from './health';
import { useAction } from './use-action';
import { useVaultData } from './vault-data';
import type { VaultItem } from '@vaultx/vault-client';

type Numbers = ReadonlyMap<string, number>;
interface Health {
  /** Undefined until every password has been rated. */
  report: HealthReport | undefined;
  /** Passwords that the last breach check did not cover. */
  unchecked: number;
  checkedAt: Date | undefined;
  checking: { done: number; total: number } | undefined;
  error: string | undefined;
  check: () => void;
}
const HealthContext = createContext<Health | null>(null);

/** Keeps the page responsive while many passwords are rated. */
const SLICE_MS = 12;
const ratingKey = (item: VaultItem) => JSON.stringify([passwordOf(item), guessableWords(item)]);

/** Lives inside VaultDataProvider, so locking the vault removes all results. Nothing is saved. */
export function VaultHealthProvider({ children }: { children: ReactNode }) {
  const { items, status } = useVaultData();
  const [ratings, setRatings] = useState<Numbers>();
  const [leaks, setLeaks] = useState<Numbers>(new Map());
  const [checkedAt, setCheckedAt] = useState<Date>();
  const [checking, setChecking] = useState<Health['checking']>();
  const { error, run } = useAction();
  const known = useRef<Numbers>(new Map());
  const abort = useRef<AbortController>(undefined);

  const rated = useMemo(
    () => [...items.values()].filter((item) => !item.trashedAt && passwordOf(item)),
    [items],
  );
  useEffect(() => {
    if (status !== 'ready') return;
    let active = true;
    void (async () => {
      // Large word lists, needed only here.
      const { guessesLog10 } = await import('./password-strength');
      const next = new Map<string, number>();
      let pause = performance.now() + SLICE_MS;
      for (const item of rated) {
        const key = ratingKey(item);
        next.set(
          key,
          known.current.get(key) ?? guessesLog10(passwordOf(item) ?? '', guessableWords(item)),
        );
        if (performance.now() > pause) {
          await new Promise((resolve) => setTimeout(resolve));
          pause = performance.now() + SLICE_MS;
        }
        if (!active) return;
      }
      if (!active) return;
      known.current = next;
      setRatings(next);
    })();
    return () => {
      active = false;
    };
  }, [rated, status]);
  useEffect(() => () => abort.current?.abort(), []);

  const report = useMemo(() => {
    // After a change the new password is rated first. Until then there is no half result.
    if (!ratings || !rated.every((item) => ratings.has(ratingKey(item)))) return undefined;
    return analyse(items.values(), {
      strength: (item) => ratings.get(ratingKey(item)) ?? 0,
      leaks: (password) => leaks.get(password),
    });
  }, [items, rated, ratings, leaks]);

  const check = useCallback(() => {
    const passwords = new Set(rated.flatMap((item) => passwordOf(item) ?? []));
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    void run(async () => {
      const found = new Map<string, number>();
      setChecking({ done: 0, total: passwords.size });
      try {
        await checkBreaches(
          passwords,
          (part) => {
            for (const [password, count] of part) found.set(password, count);
            setLeaks(new Map(found));
            setChecking({ done: found.size, total: passwords.size });
          },
          controller.signal,
        );
        setCheckedAt(new Date());
      } catch (failure) {
        if (!controller.signal.aborted) throw failure;
      } finally {
        if (!controller.signal.aborted) setChecking(undefined);
      }
    });
  }, [rated, run]);

  const unchecked = new Set(
    rated.flatMap((item) => passwordOf(item) ?? []).filter((password) => !leaks.has(password)),
  ).size;
  const value = { report, unchecked, checkedAt, checking, error, check };
  return <HealthContext value={value}>{children}</HealthContext>;
}

export function useVaultHealth(): Health {
  const health = use(HealthContext);
  if (!health) throw new Error('useVaultHealth needs VaultHealthProvider');
  return health;
}
