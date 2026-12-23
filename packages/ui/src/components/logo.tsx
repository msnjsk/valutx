import { cn } from '../cn.js';

/** Keyhole whose lower half forms the V of VaultX. */
export function Logo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden className={cn('size-7', className)}>
      <rect width="32" height="32" rx="7" fill="var(--accent)" />
      <circle cx="16" cy="11" r="4.25" fill="#fff" />
      <path
        d="M9 15.5 16 26l7-10.5"
        fill="none"
        stroke="#fff"
        strokeWidth="3.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
