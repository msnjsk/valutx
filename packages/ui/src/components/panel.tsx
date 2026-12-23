import type { LucideIcon } from 'lucide-react';
import { type ReactNode, useId } from 'react';
import { cn } from '../cn.js';

export function Panel({
  title,
  className,
  children,
}: {
  title: string;
  className?: string;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section
      aria-labelledby={id}
      className={cn('flex flex-col rounded-lg border border-line bg-surface', className)}
    >
      <h2 id={id} className="border-b border-line px-4 py-2.5 text-sm font-semibold">
        {title}
      </h2>
      {children}
    </section>
  );
}

export function EmptyState({
  icon: Icon,
  title,
  children,
  className,
}: {
  icon: LucideIcon;
  title: string;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('flex flex-col items-center px-6 py-14 text-center', className)}>
      <Icon aria-hidden className="mb-3 size-6 text-ink-muted" strokeWidth={1.5} />
      <p className="font-medium">{title}</p>
      {children && <p className="mt-1 max-w-sm text-sm text-pretty text-ink-muted">{children}</p>}
    </div>
  );
}
