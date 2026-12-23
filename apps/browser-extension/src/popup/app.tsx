import { Button, Logo } from '@vaultx/ui';
import { ExternalLink, LockKeyhole } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { askVault, lockedNoticeSchema } from '../messages';
import { type Local, permissionFor, readLocal, readToken } from '../storage';
import { Connect, SignIn, Unlock } from './access';
import { Generator } from './generator';
import { Settings } from './settings';
import { Vault } from './vault';

type Stage = 'connect' | 'sign-in' | 'locked' | 'open';
const TABS = [
  ['vault', 'Logins'],
  ['generator', 'Generator'],
  ['settings', 'Settings'],
] as const;

async function readStage(): Promise<{ stage: Stage; local: Local }> {
  const local = await readLocal();
  const { server } = local;
  if (!server || !(await chrome.permissions.contains({ origins: [permissionFor(server)] }))) {
    return { stage: 'connect', local };
  }
  if (!(await readToken())) return { stage: 'sign-in', local };
  const isOpen = await chrome.offscreen.hasDocument();
  return { stage: isOpen ? 'open' : 'locked', local };
}

export function App() {
  const [state, setState] = useState<Awaited<ReturnType<typeof readStage>>>();
  const [tab, setTab] = useState<(typeof TABS)[number][0]>('vault');
  const refresh = useCallback(() => void readStage().then(setState), []);
  const locked = useCallback(
    () =>
      // The hidden page may need a moment to close.
      void readStage().then((next) =>
        setState(next.stage === 'open' ? { ...next, stage: 'locked' } : next),
      ),
    [],
  );
  useEffect(() => {
    refresh();
    const listener = (message: unknown) => {
      if (lockedNoticeSchema.safeParse(message).success) locked();
    };
    chrome.runtime.onMessage.addListener(listener);
    return () => chrome.runtime.onMessage.removeListener(listener);
  }, [refresh, locked]);

  if (!state) return null;
  const { stage, local } = state;
  const { server = '', email } = local;
  const lock = () => void askVault({ type: 'lock' }).then(locked, locked);
  return (
    <main className="flex flex-col gap-4 p-4">
      <header className="flex items-center gap-2.5">
        <Logo />
        <h1 className="font-semibold">VaultX</h1>
        <span role="status" className="text-sm text-ink-muted">
          {stage === 'open' ? 'Unlocked' : stage === 'locked' ? 'Locked' : 'Not signed in'}
        </span>
        <span className="ml-auto flex">
          {stage !== 'connect' && (
            <Button
              variant="ghost"
              size="icon"
              aria-label="Open web vault"
              title="Open web vault"
              onClick={() => void chrome.tabs.create({ url: server })}
            >
              <ExternalLink />
            </Button>
          )}
          {stage === 'open' && (
            <Button
              variant="ghost"
              size="icon"
              aria-label="Lock vault"
              title="Lock vault"
              onClick={lock}
            >
              <LockKeyhole />
            </Button>
          )}
        </span>
      </header>
      {stage === 'connect' && <Connect known={local.server} onDone={refresh} />}
      {stage === 'sign-in' && <SignIn server={server} email={email} onDone={refresh} />}
      {stage === 'locked' && <Unlock server={server} email={email} onDone={refresh} />}
      {stage === 'open' && (
        <>
          <nav aria-label="Sections" className="flex gap-1 border-b border-line pb-2">
            {TABS.map(([key, text]) => (
              <Button
                key={key}
                variant="ghost"
                aria-current={tab === key ? 'page' : undefined}
                className={tab === key ? 'bg-hover text-ink' : ''}
                onClick={() => setTab(key)}
              >
                {text}
              </Button>
            ))}
          </nav>
          {tab === 'vault' && <Vault onLocked={locked} />}
          {tab === 'generator' && <Generator />}
          {tab === 'settings' && <Settings server={server} email={email} onLeft={refresh} />}
        </>
      )}
    </main>
  );
}
