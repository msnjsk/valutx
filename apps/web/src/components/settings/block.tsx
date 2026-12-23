import type { ReactNode } from 'react';

export function Block({
  title,
  text,
  children,
}: {
  title: string;
  text?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="border-t border-line py-5 first:border-t-0 first:pt-0 last:pb-0">
      <h3 className="text-sm font-semibold">{title}</h3>
      {text && <p className="mt-1 max-w-prose text-sm text-pretty text-ink-muted">{text}</p>}
      <div className="mt-3 max-w-md">{children}</div>
    </section>
  );
}
