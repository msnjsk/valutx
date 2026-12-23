import { Button, Notice } from '@vaultx/ui';
import { errorText } from '@vaultx/vault-client';
import { type FormEvent, type ReactNode, useCallback, useState } from 'react';
import { LockedError } from '../messages';

/** Texts of our own errors are fixed, so nothing that was typed can show up in one. */
export function useAction(onLocked?: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const run = useCallback(
    async (action: () => Promise<void>) => {
      setBusy(true);
      setError(undefined);
      try {
        await action();
      } catch (failure) {
        if (failure instanceof LockedError) onLocked?.();
        else setError(errorText(failure));
      } finally {
        setBusy(false);
      }
    },
    [onLocked],
  );
  return { busy, error, setError, run };
}

export function Form({
  busy,
  error,
  submit,
  busyText = 'Please wait',
  onSubmit,
  secondary,
  children,
}: {
  busy: boolean;
  error?: string | undefined;
  submit: string;
  busyText?: string;
  onSubmit: () => void;
  secondary?: ReactNode;
  children?: ReactNode;
}) {
  const handle = (event: FormEvent) => {
    event.preventDefault();
    if (!busy) onSubmit();
  };
  return (
    <form method="post" onSubmit={handle} className="flex flex-col gap-4">
      {children}
      {error && <Notice tone="bad">{error}</Notice>}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" variant="primary" disabled={busy}>
          {busy ? busyText : submit}
        </Button>
        {secondary}
      </div>
    </form>
  );
}
