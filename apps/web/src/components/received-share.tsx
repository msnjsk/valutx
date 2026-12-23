'use client';
import { Button, Logo, Notice, PasswordField } from '@vaultx/ui';
import type { SharedItem } from '@vaultx/validation';
import { errorText, hasCode, typeLabel } from '@vaultx/vault-client';
import { useEffect, useState } from 'react';
import { lookAtLink, openLink, type ReceivedLink } from '@/lib/shares';
import { useAction } from '@/lib/use-action';
import { AccountCard } from './account/account-card';
import { Form } from './account/form';
import { ItemFields } from './vault/item-fields';

/** For somebody with a link, who needs no account. Opening happens only after a click. */
export function ReceivedShare() {
  const [received, setReceived] = useState<ReceivedLink>();
  const [failure, setFailure] = useState<string>();
  const [items, setItems] = useState<SharedItem[]>();
  const [password, setPassword] = useState('');
  const { busy, error, run } = useAction();

  useEffect(() => {
    const read = () => {
      const { hash, pathname } = window.location;
      if (!hash) return;
      // The key must not stay in the address bar, where it can be seen, copied or synced.
      window.history.replaceState(null, '', pathname);
      setItems(undefined);
      setReceived(undefined);
      setFailure(undefined);
      lookAtLink(hash).then(setReceived, (problem: unknown) => setFailure(errorText(problem)));
    };
    if (window.location.hash) read();
    else {
      setFailure(
        (current) =>
          current ??
          'There is nothing to open here. If you have reloaded this page, open the link again from the message.',
      );
    }
    // Another link that is opened in the same tab.
    window.addEventListener('hashchange', read);
    return () => window.removeEventListener('hashchange', read);
  }, []);

  if (items) {
    return (
      <main className="mx-auto w-full max-w-lg px-4 py-10">
        <Logo className="mb-8" />
        <h1 className="text-2xl font-semibold tracking-tight">Shared with you</h1>
        <p className="mt-2 mb-6 text-sm text-pretty text-ink-muted">
          {received?.state.oneTime
            ? 'This link worked only once. Save what you need before you close the page.'
            : 'Save what you need. The link can end at any time.'}
        </p>
        {items.map((item, index) => (
          <section key={index} aria-label={item.title} className="mb-6">
            <h2 className="mb-2 font-semibold break-words">
              {item.title}{' '}
              <span className="font-normal text-ink-muted">{typeLabel(item.type)}</span>
            </h2>
            <dl className="divide-y divide-line rounded-lg border border-line bg-surface">
              <ItemFields item={item} />
            </dl>
          </section>
        ))}
      </main>
    );
  }
  if (failure) {
    return (
      <AccountCard title="This link cannot be opened">
        <Notice tone="bad">{failure}</Notice>
      </AccountCard>
    );
  }
  if (!received) {
    return (
      <p role="status" className="p-6 text-sm text-ink-muted">
        Loading
      </p>
    );
  }
  const { oneTime, expiresAt, passwordSalt } = received.state;
  const open = async () => {
    try {
      setItems(await openLink(received, password));
      setPassword('');
    } catch (problem) {
      if (!hasCode(problem, 'share_unavailable')) throw problem;
      setFailure(errorText(problem));
    }
  };
  return (
    <AccountCard
      title="Somebody shared something with you"
      intro={
        <>
          It was encrypted for this link and is decrypted on this device.
          {oneTime && ' You can open it only once.'}
          {expiresAt &&
            ` It can be opened until ${new Date(expiresAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}.`}
        </>
      }
    >
      {passwordSalt === null ? (
        <>
          {error && <Notice tone="bad">{error}</Notice>}
          <Button
            variant="primary"
            className="self-start"
            disabled={busy}
            onClick={() => void run(open)}
          >
            {busy ? 'Opening' : 'Open'}
          </Button>
        </>
      ) : (
        <Form
          busy={busy}
          error={error}
          submit="Open"
          busyText="Opening"
          onSubmit={() => void run(open)}
        >
          <PasswordField
            label="Password for this link"
            hint="You got it from the person who sent the link."
            autoComplete="off"
            required
            autoFocus
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </Form>
      )}
    </AccountCard>
  );
}
