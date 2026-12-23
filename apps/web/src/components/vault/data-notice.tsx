'use client';
import { Button, Notice } from '@vaultx/ui';
import type { ReactNode } from 'react';
import { conflictsOf } from '@vaultx/vault-client';
import { VaultLink } from '@/lib/navigate';
import { useVaultData } from '@/lib/vault-data';
import { ConfirmButton } from './confirm';

const records = (count: number) => (count === 1 ? '1 entry' : `${count} entries`);

/** What the check of the server's answer found. Shown above every page with vault content. */
export function DataNotice() {
  const data = useVaultData();
  const { unreadable, altered, older, stale, store, offline, refused, items } = data;
  const conflicts = conflictsOf(items).length;
  const details = (
    <VaultLink href="/settings/sync" className="font-medium underline underline-offset-4">
      Show details
    </VaultLink>
  );
  const retry = <Button onClick={() => void store.load()}>Try again</Button>;
  const notices: [string, ReactNode][] = [];
  if (older) {
    notices.push([
      'older',
      <div key="older" className="flex flex-wrap items-center gap-3">
        The server has an older state than before, for example after a backup was restored. If you
        do not expect this, ask the administrator first.
        <ConfirmButton
          title="Use the older state?"
          text="What you see will be replaced by the state of the server. Items that are only in the newer state will be gone from this device."
          confirm="Use older state"
          onConfirm={() => store.acceptOlder()}
        >
          Use the state of the server
        </ConfirmButton>
      </div>,
    ]);
  }
  if (unreadable.size > 0) {
    notices.push([
      'unreadable',
      `${records(unreadable.size)} could not be opened. The data on the server is damaged or was exchanged, or it comes from a newer version of VaultX.`,
    ]);
  }
  if (altered.size > 0) {
    notices.push([
      'altered',
      `The server files ${records(altered.size)} differently than you did. VaultX uses the folder and tags that you saved.`,
    ]);
  }
  if (conflicts > 0) {
    notices.push([
      'conflicts',
      <div key="conflicts">
        {conflicts === 1 ? '1 item was' : `${conflicts} items were`} changed in two places. Both
        versions are kept. {details}
      </div>,
    ]);
  }
  if (refused) {
    notices.push([
      'refused',
      <div key="refused">The server does not accept your latest changes. {details}</div>,
    ]);
  }
  if (stale) {
    notices.push([
      'stale',
      <div key="stale" className="flex flex-wrap items-center gap-3">
        {offline
          ? 'The server cannot be reached. You can go on working: changes are kept on this device, encrypted, and sent later.'
          : 'This may not be the latest state, because the server cannot be reached.'}{' '}
        {retry}
      </div>,
    ]);
  }
  if (notices.length === 0) return null;
  return (
    <div className="mb-4 flex flex-col gap-2">
      {notices.map(([key, content]) => (
        <Notice key={key} tone="warn">
          {content}
        </Notice>
      ))}
    </div>
  );
}

/** Shows its children once the vault is read. */
export function WhenLoaded({ children }: { children: ReactNode }) {
  const { status, store } = useVaultData();
  if (status === 'loading') {
    return (
      <p role="status" className="py-6 text-sm text-ink-muted">
        Opening your items
      </p>
    );
  }
  if (status === 'failed') {
    return (
      <div className="flex flex-col items-start gap-3">
        <Notice tone="bad">Your items could not be loaded from the server.</Notice>
        <Button onClick={() => void store.load()}>Try again</Button>
      </div>
    );
  }
  return (
    <>
      <DataNotice />
      {children}
    </>
  );
}
