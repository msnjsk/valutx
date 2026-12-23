'use client';
import { Button, Notice, TextField } from '@vaultx/ui';
import type { FormEvent, ReactNode } from 'react';

/** `method="post"` and fields without names: nothing typed can end up in the address. */
export function Form({
  busy,
  error,
  submit,
  busyText = 'Please wait',
  disabled,
  onSubmit,
  secondary,
  children,
}: {
  busy: boolean;
  error?: string | undefined;
  submit: string;
  busyText?: string;
  disabled?: boolean;
  onSubmit: () => void;
  secondary?: ReactNode;
  children?: ReactNode;
}) {
  const handle = (event: FormEvent) => {
    event.preventDefault();
    if (!busy && !disabled) onSubmit();
  };
  return (
    <form method="post" onSubmit={handle} className="flex flex-col gap-4">
      {children}
      {error && <Notice tone="bad">{error}</Notice>}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" variant="primary" disabled={busy || disabled}>
          {busy ? busyText : submit}
        </Button>
        {secondary}
      </div>
    </form>
  );
}

export function CodeField({
  value,
  onChange,
  autoFocus,
}: {
  value: string;
  onChange: (value: string) => void;
  autoFocus?: boolean;
}) {
  return (
    <TextField
      label="Code"
      hint="Six digits from your authenticator app, or one of your recovery codes."
      autoComplete="one-time-code"
      autoCapitalize="characters"
      spellCheck={false}
      maxLength={30}
      required
      autoFocus={autoFocus}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      className="font-mono"
    />
  );
}
