'use client';
import { Button, Notice } from '@vaultx/ui';
import type { ReactNode } from 'react';
import { useVaultData } from '@/lib/vault-data';

const records = (count: number) => (count === 1 ? '1 entry' : `${count} entries`);

/** What the check of the server's answer found. Shown above every page with vault content. */
export function DataNotice() {
  const { unreadable, altered, older, stale, store } = useVaultData();
  const retry = <Button onClick={() => void store.load()}>Try again</Button>;
  const notices: [string, ReactNode][] = [];
  if (older) {
    notices.push([
      'older',
      'The server has an older state than before, for example after a backup was restored. Compare your latest changes.',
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
  if (stale) {
    notices.push([
      'stale',
      <div key="stale" className="flex flex-wrap items-center gap-3">
        This may not be the latest state, because the server cannot be reached. {retry}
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
