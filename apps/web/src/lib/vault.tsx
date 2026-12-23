'use client';
import { useQueryClient } from '@tanstack/react-query';
import { ApiError } from '@vaultx/api-client';
import type { VaultKey } from '@vaultx/crypto';
import type { Session } from '@vaultx/validation';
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
import { api, onSignedOut } from './api';
import { clearClipboard } from './clipboard';
import {
  closeCopies,
  countPending,
  deleteCopy,
  isSignOutOwed,
  LocalError,
  rememberSession,
  savedSession,
  setSignOutOwed,
} from '@vaultx/vault-client';
import { removeShell } from './shell';

/** The vault key exists only in this state: not extractable, and gone after a reload. */
export type VaultState =
  | { status: 'loading' | 'signed-out' | 'unreachable' }
  | { status: 'locked'; session: Session }
  | { status: 'unlocked'; session: Session; vaultKey: VaultKey };

interface Vault {
  state: VaultState;
  /** After a sign-in, an unlock or a password change. */
  open(session: Session, vaultKey: VaultKey): void;
  lock(): void;
  /** Deletes the copy on this device as well. Refuses if changes are only here, unless told so. */
  signOut(options?: { discard?: boolean }): Promise<void>;
  /** Reads the session again after a change of settings. The vault stays unlocked. */
  refresh(): Promise<void>;
}

const VaultContext = createContext<Vault | null>(null);
/** Tells other tabs. Carries one of two words and nothing else. */
type TabMessage = 'lock' | 'signed-out';
const CHANNEL = 'vaultx';
const ACTIVITY = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const;

const isSignedOut = (error: unknown) => error instanceof ApiError && error.code === 'not_signed_in';
const locked = (state: VaultState): VaultState =>
  state.status === 'unlocked' ? { status: 'locked', session: state.session } : state;

export function VaultProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<VaultState>({ status: 'loading' });
  const queries = useQueryClient();
  const channel = useRef<BroadcastChannel | null>(null);

  const refresh = useCallback(async () => {
    try {
      if (await isSignOutOwed()) {
        await api.logout().catch((error: unknown) => {
          if (!isSignedOut(error)) throw error;
        });
        await setSignOutOwed(false);
      }
      const session = await api.session();
      await rememberSession(session);
      const { id, keyVersion } = session.vault;
      setState((current) =>
        current.status === 'unlocked' &&
        current.session.vault.id === id &&
        current.session.vault.keyVersion === keyVersion
          ? { ...current, session }
          : { status: 'locked', session },
      );
    } catch (error) {
      if (isSignedOut(error)) {
        await closeCopies();
        setState({ status: 'signed-out' });
        return;
      }
      // Without the server, the copy on this device can still be opened.
      const session = await savedSession();
      setState((current) => {
        if (current.status !== 'loading' && current.status !== 'unreachable') return current;
        return session ? { status: 'locked', session } : { status: 'unreachable' };
      });
    }
  }, []);

  const forget = useCallback(
    (next: (state: VaultState) => VaultState) => {
      setState(next);
      void clearClipboard();
      queries.removeQueries({ queryKey: ['account'] });
    },
    [queries],
  );

  useEffect(() => {
    void refresh();
    const stop = onSignedOut(() => {
      void closeCopies();
      forget(() => ({ status: 'signed-out' }));
    });
    const onOnline = () => void refresh();
    window.addEventListener('online', onOnline);
    const tabs = new BroadcastChannel(CHANNEL);
    channel.current = tabs;
    tabs.onmessage = ({ data }: MessageEvent<TabMessage>) => {
      if (data === 'lock') forget(locked);
      if (data === 'signed-out') forget(() => ({ status: 'signed-out' }));
    };
    return () => {
      stop();
      window.removeEventListener('online', onOnline);
      tabs.close();
    };
  }, [refresh, forget]);

  const lock = useCallback(() => {
    forget(locked);
    channel.current?.postMessage('lock' satisfies TabMessage);
  }, [forget]);

  const vaultId = 'session' in state ? state.session.vault.id : undefined;
  const signOut = useCallback(
    async ({ discard = false } = {}) => {
      if (vaultId && !discard && (await countPending(vaultId)) > 0) throw new LocalError('unsent');
      // The keys and the copy go first, also when the server cannot be reached.
      forget(locked);
      channel.current?.postMessage('lock' satisfies TabMessage);
      if (vaultId) await deleteCopy(vaultId).catch(() => undefined);
      await removeShell();
      let next: VaultState = { status: 'signed-out' };
      try {
        await api.logout();
      } catch (error) {
        if (!isSignedOut(error)) {
          // The session cookie cannot be deleted from here. The server is told as soon as it answers.
          await setSignOutOwed(true);
          next = { status: 'unreachable' };
        }
      }
      forget(() => next);
      channel.current?.postMessage('signed-out' satisfies TabMessage);
    },
    [forget, vaultId],
  );

  const open = useCallback((session: Session, vaultKey: VaultKey) => {
    void rememberSession(session);
    setState({ status: 'unlocked', session, vaultKey });
  }, []);

  const lockAfter = state.status === 'unlocked' ? state.session.autoLockSeconds : null;
  useEffect(() => {
    if (lockAfter === null) return;
    // Compares times instead of trusting one long timer: timers stop while a computer sleeps.
    let last = Date.now();
    const touch = () => {
      last = Date.now();
    };
    const check = () => {
      if (Date.now() - last >= lockAfter * 1000) forget(locked);
    };
    const timer = setInterval(check, 1000);
    // Checked before the first key press after sleep can count as activity.
    document.addEventListener('visibilitychange', check);
    for (const name of ACTIVITY) {
      window.addEventListener(name, check, { capture: true, passive: true });
      window.addEventListener(name, touch, { capture: true, passive: true });
    }
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
      for (const name of ACTIVITY) {
        window.removeEventListener(name, check, { capture: true });
        window.removeEventListener(name, touch, { capture: true });
      }
    };
  }, [lockAfter, forget]);

  const value = useMemo(
    () => ({ state, open, lock, signOut, refresh }),
    [state, open, lock, signOut, refresh],
  );
  return <VaultContext value={value}>{children}</VaultContext>;
}

export function useVault(): Vault {
  const vault = use(VaultContext);
  if (!vault) throw new Error('useVault needs VaultProvider');
  return vault;
}

export function useVaultKey(): VaultKey {
  const { state } = useVault();
  if (state.status !== 'unlocked') throw new Error('The vault is locked');
  return state.vaultKey;
}

/** For pages behind the vault gate, which are shown only while unlocked. */
export function useSession(): Session {
  const { state } = useVault();
  if (state.status !== 'unlocked') throw new Error('The vault is locked');
  return state.session;
}
