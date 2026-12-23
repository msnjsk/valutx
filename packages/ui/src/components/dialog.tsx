'use client';
import { Dialog as Primitive } from 'radix-ui';
import type { ComponentProps } from 'react';
import { cn } from '../cn.js';

export const Dialog = Primitive.Root;
export const DialogTrigger = Primitive.Trigger;
export const DialogClose = Primitive.Close;

interface DialogContentProps extends ComponentProps<typeof Primitive.Content> {
  /** Announced by screen readers. Render a visible heading separately if one is wanted. */
  label: string;
  placement?: 'center' | 'left' | 'right';
}

export function DialogContent({
  label,
  placement = 'center',
  className,
  children,
  ...props
}: DialogContentProps) {
  return (
    <Primitive.Portal>
      <Primitive.Overlay className="fixed inset-0 z-40 bg-black/45" />
      <Primitive.Content
        aria-describedby={undefined}
        className={cn(
          'fixed z-50 border-line bg-raised shadow-xl shadow-black/20 outline-none',
          placement === 'center' &&
            'animate-pop inset-x-4 top-[12vh] mx-auto max-w-lg overflow-hidden rounded-xl border',
          placement === 'right' &&
            'inset-y-0 right-0 flex w-full flex-col overflow-y-auto border-l sm:max-w-lg',
          placement === 'left' && 'inset-y-0 left-0 w-72 max-w-[85vw] overflow-y-auto border-r',
          className,
        )}
        {...props}
      >
        <Primitive.Title className="sr-only">{label}</Primitive.Title>
        {children}
      </Primitive.Content>
    </Primitive.Portal>
  );
}
