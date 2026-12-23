'use client';
import type { VaultKey } from '@vaultx/crypto';
import {
  createContext,
  type ReactNode,
  use,
  useEffect,
  useState,
  useSyncExternalStore,
} from 'react';
import { openCopy, readSeen, type VaultSnapshot, VaultStore } from '@vaultx/vault-client';
import { api } from './api';
import { installShell } from './shell';
import { useVault } from './vault';

const StoreContext = createContext<VaultStore | null>(null);

/** How often a visible page looks for changes, and how soon it tries again without a connection. */
const POLL_MS = 60_000;
const RETRY_MS = 15_000;

/** Lives only while the vault is unlocked: locking removes it, and with it all decrypted data. */
export function VaultDataProvider({
  vaultKey,
  vaultId,
  keyVersion,
  children,
}: {
  vaultKey: VaultKey;
  vaultId: string;
  keyVersion: number;
  children: ReactNode;
}) {
  const [store, setStore] = useState<VaultStore>();
  const { refresh } = useVault();
  useEffect(() => {
    let created: VaultStore | undefined;
    let isActive = true;
    let last = Date.now();
    let wasStale = false;
    const load = () => {
      last = Date.now();
      void created?.load();
    };
    const start = async () => {
      const [copy, seen] = await Promise.all([openCopy(vaultId), readSeen(vaultId)]);
      if (!isActive) return;
      created = new VaultStore(api, vaultKey, keyVersion, copy, seen, vaultId);
      created.subscribe(() => {
        const isStale = created?.snapshot().stale ?? false;
        // Settings and the wrapped key may have changed in the meantime.
        if (wasStale && !isStale && isActive) void refresh();
        wasStale = isStale;
      });
      setStore(created);
      load();
      if (copy) void installShell();
    };
    void start();
    const onVisible = () => {
      if (document.visibilityState === 'visible') load();
    };
    const timer = setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      if (created?.snapshot().stale || Date.now() - last >= POLL_MS) load();
    }, RETRY_MS);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', load);
    return () => {
      isActive = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', load);
      created?.close();
    };
  }, [vaultKey, vaultId, keyVersion, refresh]);
  return store ? <StoreContext value={store}>{children}</StoreContext> : null;
}

export function useVaultStore(): VaultStore {
  const store = use(StoreContext);
  if (!store) throw new Error('useVaultStore needs VaultDataProvider');
  return store;
}

export function useVaultData(): VaultSnapshot & { store: VaultStore; writable: boolean } {
  const store = useVaultStore();
  const { state } = useVault();
  const snapshot = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot);
  const writable = state.status === 'unlocked' && state.session.vaultStorage !== 'closed';
  return { ...snapshot, store, writable };
}
