import { Logo } from '@vaultx/ui';
import type { ReactNode } from 'react';

/** The frame of every page outside the vault. */
export function AccountCard({
  title,
  intro,
  children,
  footer,
}: {
  title: string;
  intro?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-sm flex-col justify-center px-4 py-10">
      <Logo className="mb-8" />
      <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
      {intro && <div className="mt-2 text-sm text-pretty text-ink-muted">{intro}</div>}
      <div className="mt-6 flex flex-col gap-4">{children}</div>
      {footer && (
        <div className="mt-8 flex flex-col gap-2 border-t border-line pt-4 text-sm text-ink-muted [&_a]:text-accent-ink [&_a]:underline">
          {footer}
        </div>
      )}
    </main>
  );
}
