'use client';
import { Eye, EyeOff } from 'lucide-react';
import { type ComponentProps, type ReactNode, useId, useState } from 'react';
import { cn } from '../cn.js';

export type TextFieldProps = Omit<ComponentProps<'input'>, 'id' | 'name'> & {
  label: string;
  hint?: ReactNode;
  error?: string | undefined;
  /** Button inside the field, at its end. */
  action?: ReactNode;
};

/**
 * There is deliberately no `name`: a form that is sent before the page's script runs would put
 * named fields into the URL or a request body.
 */
export function TextField({ label, hint, error, action, className, ...props }: TextFieldProps) {
  const id = useId();
  const described = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(' ');
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <div className="relative">
        <input
          id={id}
          aria-invalid={error ? true : undefined}
          aria-describedby={described || undefined}
          className={cn(
            'h-10 w-full rounded-md border border-line-strong bg-surface px-3 text-base text-ink read-only:bg-canvas disabled:opacity-55 aria-invalid:border-bad sm:text-sm',
            action && 'pr-10',
            className,
          )}
          {...props}
        />
        {action}
      </div>
      {hint && (
        <div id={`${id}-hint`} className="text-sm text-pretty text-ink-muted">
          {hint}
        </div>
      )}
      {error && (
        <p id={`${id}-error`} className="text-sm text-bad">
          {error}
        </p>
      )}
    </div>
  );
}

export function PasswordField(props: Omit<TextFieldProps, 'type' | 'action'>) {
  const [visible, setVisible] = useState(false);
  const Icon = visible ? EyeOff : Eye;
  return (
    <TextField
      {...props}
      type={visible ? 'text' : 'password'}
      autoCapitalize="none"
      autoCorrect="off"
      spellCheck={false}
      className={cn(visible && 'font-mono', props.className)}
      action={
        <button
          type="button"
          aria-label={visible ? 'Hide password' : 'Show password'}
          aria-pressed={visible}
          onClick={() => setVisible(!visible)}
          className="absolute inset-y-0 right-0 flex w-10 items-center justify-center rounded-md text-ink-muted hover:text-ink"
        >
          <Icon aria-hidden className="size-4" />
        </button>
      }
    />
  );
}

export function Checkbox({
  children,
  ...props
}: Omit<ComponentProps<'input'>, 'type' | 'name'> & { children: ReactNode }) {
  return (
    <label className="flex items-start gap-2.5 text-sm">
      <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-accent" {...props} />
      <span className="text-pretty">{children}</span>
    </label>
  );
}

const TONES = {
  bad: 'border-bad text-bad',
  warn: 'border-transparent bg-warn-soft text-warn',
  good: 'border-good text-good',
} as const;

/** Errors are announced at once; other notices when the reader is idle. */
export function Notice({ tone, children }: { tone: keyof typeof TONES; children: ReactNode }) {
  return (
    <div
      role={tone === 'bad' ? 'alert' : 'status'}
      className={cn('rounded-md border px-3 py-2 text-sm text-pretty', TONES[tone])}
    >
      {children}
    </div>
  );
}
