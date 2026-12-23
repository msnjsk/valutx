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
import { useVault } from './vault';
import { type VaultSnapshot, VaultStore } from './vault-store';

const StoreContext = createContext<VaultStore | null>(null);

/** Lives only while the vault is unlocked: locking removes it, and with it all decrypted data. */
export function VaultDataProvider({
  vaultKey,
  keyVersion,
  children,
}: {
  vaultKey: VaultKey;
  keyVersion: number;
  children: ReactNode;
}) {
  const [store, setStore] = useState<VaultStore>();
  useEffect(() => {
    const created = new VaultStore(vaultKey, keyVersion);
    setStore(created);
    void created.load();
    const onVisible = () => {
      if (document.visibilityState === 'visible') void created.load();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      created.close();
    };
  }, [vaultKey, keyVersion]);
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
