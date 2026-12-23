'use client';
import { Button, type ButtonProps, Dialog, DialogContent, DialogTrigger, Notice } from '@vaultx/ui';
import { type ReactNode, useState } from 'react';
import { useAction } from '@/lib/use-action';

/** For what cannot be undone. */
export function ConfirmButton({
  title,
  text,
  confirm,
  onConfirm,
  children,
  ...button
}: Omit<ButtonProps, 'onClick' | 'title'> & {
  title: string;
  text: ReactNode;
  confirm: string;
  onConfirm: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const { busy, error, setError, run } = useAction();
  const change = (next: boolean) => {
    setOpen(next);
    setError(undefined);
  };
  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogTrigger asChild>
        <Button {...button}>{children}</Button>
      </DialogTrigger>
      <DialogContent label={title} className="p-5">
        <p aria-hidden className="font-semibold">
          {title}
        </p>
        <p className="mt-1.5 mb-5 text-sm text-pretty text-ink-muted">{text}</p>
        {error && (
          <div className="mb-4">
            <Notice tone="bad">{error}</Notice>
          </div>
        )}
        <div className="flex justify-end gap-2">
          <Button onClick={() => change(false)}>Cancel</Button>
          <Button
            variant="danger"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await onConfirm();
                setOpen(false);
              })
            }
          >
            {confirm}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
