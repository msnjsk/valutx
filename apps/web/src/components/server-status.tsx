'use client';
import { cn, Tooltip } from '@vaultx/ui';
import { useReadiness } from '@/lib/use-readiness';

/** Shows whether the server is reachable. It becomes the sync status when sync exists. */
export function ServerStatus() {
  const { data, isPending } = useReadiness();
  const state = isPending
    ? { label: 'Connecting', dot: 'bg-ink-muted', detail: 'Contacting the server.' }
    : data?.status === 'ok'
      ? {
          label: 'Online',
          dot: 'bg-good',
          detail: 'The server is reachable. Sync is not built yet.',
        }
      : data
        ? {
            label: 'Degraded',
            dot: 'bg-warn',
            detail: 'The server answers, but its database or cache is down.',
          }
        : { label: 'Offline', dot: 'bg-bad', detail: 'The server cannot be reached.' };
  return (
    <Tooltip content={state.detail}>
      <span
        role="status"
        tabIndex={0}
        aria-label={`Server: ${state.label}`}
        className="flex h-9 items-center gap-2 rounded-md px-2 text-sm text-ink-muted"
      >
        <span aria-hidden className={cn('size-2 rounded-full', state.dot)} />
        <span className="hidden lg:inline">{state.label}</span>
      </span>
    </Tooltip>
  );
}
