import { Button, Notice, TextField } from '@vaultx/ui';
import { KeyRound, Timer, User } from 'lucide-react';
import { type ReactNode, useCallback, useEffect, useState } from 'react';
import { askVault, LockedError, type LoginSummary, type VaultView } from '../messages';
import { readLocal, rememberUse } from '../storage';
import { type ActiveTab, activeTab, FILL_TEXT, fillTab } from './fill';

type Field = 'username' | 'password' | 'code';
const COPIED: Record<Field, string> = {
  username: 'Username copied.',
  password: 'Password copied. The clipboard is emptied in a moment.',
  code: 'Code copied. The clipboard is emptied in a moment.',
};

function Logins({
  title,
  logins,
  onChoose,
  onCopy,
}: {
  title: string;
  logins: LoginSummary[];
  /** Missing where a login cannot be filled in, because it belongs to another website. */
  onChoose?: (login: LoginSummary) => void;
  onCopy: (login: LoginSummary, field: Field) => void;
}) {
  if (logins.length === 0) return null;
  const about = ({ title: name, username, site }: LoginSummary) => (
    <>
      <span className="block truncate text-sm font-medium">{name}</span>
      <span className="block truncate text-xs text-ink-muted">
        {[username, site].filter(Boolean).join(' · ')}
      </span>
    </>
  );
  const copy = (login: LoginSummary, field: Field, name: string, icon: ReactNode) => (
    <Button
      variant="ghost"
      size="icon"
      aria-label={`Copy ${name} of ${login.title}`}
      title={`Copy ${name}`}
      onClick={() => onCopy(login, field)}
    >
      {icon}
    </Button>
  );
  return (
    <section aria-label={title}>
      <h2 className="mb-1 text-xs font-semibold text-ink-muted">{title}</h2>
      <ul className="divide-y divide-line rounded-md border border-line bg-surface">
        {logins.map((login) => (
          <li key={login.id} className="flex items-center gap-0.5 pr-1">
            {onChoose ? (
              <button
                type="button"
                className="min-w-0 flex-1 rounded-md px-3 py-2 text-left hover:bg-hover"
                aria-label={`Fill in ${login.title} ${login.username}`}
                onClick={() => onChoose(login)}
              >
                {about(login)}
              </button>
            ) : (
              <div className="min-w-0 flex-1 px-3 py-2">{about(login)}</div>
            )}
            {login.username && copy(login, 'username', 'username', <User />)}
            {login.hasPassword && copy(login, 'password', 'password', <KeyRound />)}
            {login.hasCode && copy(login, 'code', 'one-time code', <Timer />)}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function Vault({ onLocked }: { onLocked: () => void }) {
  const [tab, setTab] = useState<ActiveTab>();
  const [query, setQuery] = useState('');
  const [view, setView] = useState<VaultView>();
  const [note, setNote] = useState<{ tone: 'bad' | 'warn' | 'good'; text: string }>();
  const [busy, setBusy] = useState(false);

  const attempt = useCallback(
    async (action: () => Promise<void>) => {
      try {
        await action();
      } catch (error) {
        if (error instanceof LockedError) onLocked();
        else
          setNote({
            tone: 'bad',
            text: error instanceof Error ? error.message : 'This did not work.',
          });
      }
    },
    [onLocked],
  );
  const show = useCallback(async (at: ActiveTab | undefined, text: string) => {
    const { recent } = await readLocal();
    const place = at ? { tabId: at.id, ...(at.url ? { url: at.url } : {}) } : {};
    setView(await askVault({ type: 'view', query: text, recent, ...place }));
  }, []);
  useEffect(() => {
    void activeTab().then(setTab);
  }, []);
  useEffect(() => {
    const refresh = () => void attempt(() => show(tab, query));
    refresh();
    // The vault may still be loading, or another device changed it.
    const timer = setInterval(refresh, 2000);
    return () => clearInterval(timer);
  }, [tab, query, show, attempt]);

  const choose = (login: LoginSummary) =>
    void attempt(async () => {
      if (!tab) return;
      const result = await fillTab(tab.id, login.id).catch((error: unknown) => {
        if (error instanceof LockedError) throw error;
        throw new Error('VaultX cannot fill in this page. Load the page again and try once more.');
      });
      await rememberUse(login.id);
      if (result === 'filled' || result === 'password-only') window.close();
      else setNote({ tone: 'warn', text: FILL_TEXT[result] });
    });
  const copy = (login: LoginSummary, field: Field) =>
    void attempt(async () => {
      const value = await askVault({ type: 'secret', id: login.id, field });
      await navigator.clipboard.writeText(value);
      if (field !== 'username') await askVault({ type: 'copied' });
      await rememberUse(login.id);
      setNote({ tone: 'good', text: COPIED[field] });
    });
  const decide = (type: 'accept' | 'dismiss') =>
    void attempt(async () => {
      if (!tab) return;
      setBusy(true);
      try {
        await askVault({ type, tabId: tab.id });
        await chrome.action.setBadgeText({ tabId: tab.id, text: '' });
        if (type === 'accept') setNote({ tone: 'good', text: 'Saved in your vault.' });
        await show(tab, query);
      } finally {
        setBusy(false);
      }
    });

  if (!view || view.status === 'loading') {
    return (
      <p role="status" className="text-sm text-ink-muted">
        Opening your vault
      </p>
    );
  }
  if (view.status === 'failed') {
    return (
      <div className="flex flex-col items-start gap-3">
        <Notice tone="bad">Your logins could not be loaded from the server.</Notice>
        <Button
          onClick={() =>
            void attempt(() => askVault({ type: 'reload' }).then(() => show(tab, query)))
          }
        >
          Try again
        </Button>
      </div>
    );
  }
  const { suggestion, matches, recent, found } = view;
  const isSearch = query.trim() !== '';
  const others = recent.filter(({ id }) => !matches.some((match) => match.id === id));
  return (
    <div className="flex flex-col gap-3">
      {suggestion && (
        <section aria-label="Save login" className="rounded-md border border-accent bg-surface p-3">
          <p className="text-sm font-medium text-pretty">
            {suggestion.kind === 'save'
              ? `Save the login for ${suggestion.site}?`
              : `Update the password of ${suggestion.title}?`}
          </p>
          <p className="mt-0.5 text-sm break-all text-ink-muted">
            {suggestion.username || 'Without a username'}
            {suggestion.kind === 'update' && `, used on ${suggestion.site}`}
          </p>
          <div className="mt-3 flex gap-2">
            <Button variant="primary" disabled={busy} onClick={() => decide('accept')}>
              {suggestion.kind === 'save' ? 'Save' : 'Update'}
            </Button>
            <Button variant="ghost" disabled={busy} onClick={() => decide('dismiss')}>
              Not now
            </Button>
          </div>
        </section>
      )}
      {note && <Notice tone={note.tone}>{note.text}</Notice>}
      {view.older && (
        <Notice tone="bad">
          The server has an older state than before. Open the web vault to see what happened.
        </Notice>
      )}
      {view.stale && (
        <Notice tone="warn">The server cannot be reached. This may be out of date.</Notice>
      )}
      <TextField
        label="Search logins"
        type="search"
        autoFocus
        autoComplete="off"
        spellCheck={false}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      {isSearch ? (
        <>
          <Logins title="Results" logins={found} onCopy={copy} />
          {found.length === 0 && <p className="text-sm text-ink-muted">No login found.</p>}
        </>
      ) : (
        <>
          <Logins title="For this website" logins={matches} onChoose={choose} onCopy={copy} />
          <Logins title="Recently used" logins={others} onCopy={copy} />
          {matches.length === 0 && (
            <p className="text-sm text-pretty text-ink-muted">
              There is no saved login for this website.
            </p>
          )}
        </>
      )}
    </div>
  );
}
