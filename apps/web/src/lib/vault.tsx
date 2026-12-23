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
  signOut(): Promise<void>;
  /** Reads the session again after a change of settings. The vault stays unlocked. */
  refresh(): Promise<void>;
}

const VaultContext = createContext<Vault | null>(null);
/** Tells other tabs. Carries one of two words and nothing else. */
type TabMessage = 'lock' | 'signed-out';
const CHANNEL = 'vaultx';
const ACTIVITY = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const;

const locked = (state: VaultState): VaultState =>
  state.status === 'unlocked' ? { status: 'locked', session: state.session } : state;

export function VaultProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<VaultState>({ status: 'loading' });
  const queries = useQueryClient();
  const channel = useRef<BroadcastChannel | null>(null);

  const refresh = useCallback(async () => {
    try {
      const session = await api.session();
      setState((current) =>
        current.status === 'unlocked' && current.session.vault.id === session.vault.id
          ? { ...current, session }
          : { status: 'locked', session },
      );
    } catch (error) {
      const ended = error instanceof ApiError && error.code === 'not_signed_in';
      setState((current) => {
        if (ended) return { status: 'signed-out' };
        return current.status === 'loading' ? { status: 'unreachable' } : current;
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
    const stop = onSignedOut(() => forget(() => ({ status: 'signed-out' })));
    const tabs = new BroadcastChannel(CHANNEL);
    channel.current = tabs;
    tabs.onmessage = ({ data }: MessageEvent<TabMessage>) => {
      if (data === 'lock') forget(locked);
      if (data === 'signed-out') forget(() => ({ status: 'signed-out' }));
    };
    return () => {
      stop();
      tabs.close();
    };
  }, [refresh, forget]);

  const lock = useCallback(() => {
    forget(locked);
    channel.current?.postMessage('lock' satisfies TabMessage);
  }, [forget]);

  const signOut = useCallback(async () => {
    // The keys go first, also when the server cannot be reached.
    forget(locked);
    channel.current?.postMessage('lock' satisfies TabMessage);
    try {
      await api.logout();
    } catch (error) {
      if (!(error instanceof ApiError) || error.code !== 'not_signed_in') throw error;
    }
    forget(() => ({ status: 'signed-out' }));
    channel.current?.postMessage('signed-out' satisfies TabMessage);
  }, [forget]);

  const open = useCallback((session: Session, vaultKey: VaultKey) => {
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

/** For pages behind the vault gate, which are shown only while unlocked. */
export function useSession(): Session {
  const { state } = useVault();
  if (state.status !== 'unlocked') throw new Error('The vault is locked');
  return state.session;
}
