import { cva, type VariantProps } from 'class-variance-authority';
import type { ComponentProps } from 'react';
import { cn } from '../cn.js';

const buttonVariants = cva(
  'inline-flex shrink-0 items-center justify-center gap-2 rounded-md font-medium whitespace-nowrap transition-colors disabled:opacity-55 aria-disabled:cursor-not-allowed aria-disabled:opacity-55 [&_svg]:size-4 [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        primary: 'bg-accent text-white not-disabled:not-aria-disabled:hover:bg-accent-hover',
        outline:
          'border border-line bg-surface text-ink not-disabled:not-aria-disabled:hover:bg-hover',
        danger: 'bg-surface border border-bad text-bad not-disabled:hover:bg-hover',
        ghost:
          'text-ink-muted not-disabled:not-aria-disabled:hover:bg-hover not-disabled:not-aria-disabled:hover:text-ink data-[state=open]:bg-hover data-[state=open]:text-ink',
      },
      size: { md: 'h-9 px-3 text-sm', icon: 'size-9' },
    },
    defaultVariants: { variant: 'outline', size: 'md' },
  },
);

export type ButtonProps = ComponentProps<'button'> & VariantProps<typeof buttonVariants>;

export function Button({ className, variant, size, type = 'button', ...props }: ButtonProps) {
  return (
    <button type={type} className={cn(buttonVariants({ variant, size }), className)} {...props} />
  );
}
