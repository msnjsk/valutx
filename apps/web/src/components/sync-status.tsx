'use client';
import { cn, Tooltip } from '@vaultx/ui';
import { VaultLink } from '@/lib/navigate';
import { useVaultData } from '@/lib/vault-data';

/** Whether this device and the server have the same. Leads to the details. */
export function SyncStatus() {
  const { status, stale, pending, refused, lastSyncedAt } = useVaultData();
  const waiting = pending.size;
  const last = lastSyncedAt
    ? `Last synced ${new Date(lastSyncedAt).toLocaleTimeString(undefined, { timeStyle: 'short' })}.`
    : 'Not synced yet.';
  const state = refused
    ? { label: 'Not synced', dot: 'bg-bad', detail: 'The server does not accept a change.' }
    : stale || status === 'failed'
      ? { label: waiting ? `Offline, ${waiting} waiting` : 'Offline', dot: 'bg-bad', detail: last }
      : status === 'loading'
        ? { label: 'Connecting', dot: 'bg-ink-muted', detail: 'Contacting the server.' }
        : waiting
          ? { label: `${waiting} waiting`, dot: 'bg-warn', detail: 'Sending changes.' }
          : { label: 'Synced', dot: 'bg-good', detail: last };
  return (
    <Tooltip content={state.detail}>
      <VaultLink
        href="/settings/sync"
        aria-label={`Sync: ${state.label}`}
        className="flex h-9 items-center gap-2 rounded-md px-2 text-sm text-ink-muted hover:bg-hover"
      >
        <span aria-hidden className={cn('size-2 rounded-full', state.dot)} />
        <span className="hidden lg:inline">{state.label}</span>
        <span role="status" className="sr-only">
          {state.label}
        </span>
      </VaultLink>
    </Tooltip>
  );
}
