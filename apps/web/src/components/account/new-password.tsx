'use client';
import { cn, PasswordField } from '@vaultx/ui';
import { type ReactNode, useDeferredValue, useEffect, useState } from 'react';
import type { Strength } from '@/lib/password-strength';

/** Two fields and a strength estimate that is made on this device. */
export function useNewPassword(
  email: string,
  { label = 'New master password', hint = 'Do not use this password anywhere else.' } = {},
): {
  password: string;
  ready: boolean;
  clear: () => void;
  fields: ReactNode;
} {
  const [password, setPassword] = useState('');
  const [repeated, setRepeated] = useState('');
  const [result, setResult] = useState<{ password: string; strength: Strength }>();
  const deferred = useDeferredValue(password);

  useEffect(() => {
    let current = true;
    // Large word lists, so loaded only where a password is chosen.
    void import('@/lib/password-strength').then(({ strengthOf }) => {
      if (current) setResult({ password: deferred, strength: strengthOf(deferred, email) });
    });
    return () => {
      current = false;
    };
  }, [deferred, email]);

  const strength = result?.strength;
  const checked = result?.password === password && strength?.accepted === true;
  const differs = repeated.length > 0 && !password.startsWith(repeated);
  const clear = () => {
    setPassword('');
    setRepeated('');
  };
  const fields = (
    <>
      <PasswordField
        label={label}
        autoComplete="new-password"
        required
        value={password}
        onChange={(event) => setPassword(event.target.value)}
        hint={
          <>
            <span
              role="meter"
              aria-label="Password strength"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round((strength?.progress ?? 0) * 100)}
              aria-valuetext={strength?.text}
              className="mb-1.5 block h-1 rounded-full bg-line"
            >
              <span
                className={cn(
                  'block h-full rounded-full transition-[width]',
                  strength?.accepted ? 'bg-good' : 'bg-warn',
                )}
                style={{ width: `${(password ? (strength?.progress ?? 0) : 0) * 100}%` }}
              />
            </span>
            {password
              ? (strength?.text ?? 'Checking')
              : `Four or more random words work well. ${hint}`}
          </>
        }
      />
      <PasswordField
        label="Repeat the password"
        autoComplete="new-password"
        required
        value={repeated}
        onChange={(event) => setRepeated(event.target.value)}
        error={differs ? 'The two passwords are different.' : undefined}
      />
    </>
  );
  return { password, ready: checked && password === repeated, clear, fields };
}
