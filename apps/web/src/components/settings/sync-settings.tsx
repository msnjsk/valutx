'use client';
import { Button, Notice } from '@vaultx/ui';
import { useEffect, useState } from 'react';
import { ConfirmButton } from '@/components/vault/confirm';
import { useItemPanel } from '@/components/vault/item-panel';
import { errorCodeText } from '@/lib/errors';
import { accountOf, conflictsOf, keepBoth, keepMine, keepTheirs } from '@/lib/items';
import { createCopy, deleteCopy } from '@/lib/offline-copy';
import { installShell, removeShell } from '@/lib/shell';
import { useAction } from '@/lib/use-action';
import { useSession } from '@/lib/vault';
import { useVaultData } from '@/lib/vault-data';
import type { SyncNote, VaultItem } from '@/lib/vault-store';
import { Block } from './block';

const time = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
export const changes = (count: number) => (count === 1 ? '1 change' : `${count} changes`);

export function SyncSettings() {
  return (
    <>
      <State />
      <Conflicts />
      <Notes />
      <OfflineCopySetting />
    </>
  );
}

function State() {
  const { store, status, stale, lastSyncedAt, pending, refused } = useVaultData();
  const isAway = stale || status === 'failed';
  const { busy, run } = useAction();
  return (
    <Block title={isAway ? 'The server cannot be reached' : 'Connected to the server'}>
      <div className="flex flex-col items-start gap-3 text-sm">
        <p className="text-ink-muted">
          {lastSyncedAt ? `Last synced ${time(lastSyncedAt)}.` : 'Not synced yet.'}{' '}
          {pending.size > 0
            ? `${changes(pending.size)} on this device ${pending.size === 1 ? 'is' : 'are'} not on the server yet.`
            : 'No change is waiting.'}
        </p>
        {refused && (
          <Notice tone="bad">
            The server does not accept the changes: {errorCodeText(refused)}
          </Notice>
        )}
        <div className="flex flex-wrap gap-2">
          <Button disabled={busy} onClick={() => void run(() => store.load())}>
            {busy ? 'Syncing' : 'Sync now'}
          </Button>
          {pending.size > 0 && (
            <ConfirmButton
              title="Discard the waiting changes?"
              text={`${changes(pending.size)} made on this device will be lost, and the server's version stays. This cannot be undone.`}
              confirm="Discard changes"
              onConfirm={() => store.discardPending()}
            >
              Discard changes
            </ConfirmButton>
          )}
        </div>
      </div>
    </Block>
  );
}

function Conflicts() {
  const { items } = useVaultData();
  const conflicts = conflictsOf(items);
  if (conflicts.length === 0) return null;
  return (
    <Block
      title="Changed in two places"
      text="These items were changed on two devices before they could sync. Nothing was merged or thrown away. Compare the two versions, then choose. The version you do not keep goes to the trash."
    >
      <ul className="divide-y divide-line">
        {conflicts.map((conflict) => (
          <Conflict key={conflict.copy.id} {...conflict} />
        ))}
      </ul>
    </Block>
  );
}

function Conflict({ copy, original }: { copy: VaultItem; original: VaultItem | undefined }) {
  const { store, writable } = useVaultData();
  const { show } = useItemPanel();
  const { busy, error, run } = useAction();
  const act = (edits: Parameters<typeof store.save>[0]) => () => void run(() => store.save(edits));
  const off = busy || !writable;
  return (
    <li className="flex flex-col gap-2 py-3 text-sm">
      <p>
        <span className="font-medium">{copy.content.title}</span>
        <span className="text-ink-muted"> {accountOf(copy)}</span>
      </p>
      <p className="text-ink-muted">
        Offline version changed {time(copy.content.modifiedAt)}.{' '}
        {original
          ? `Synced version changed ${time(original.content.modifiedAt)}.`
          : 'The original was deleted on another device.'}
      </p>
      {error && <Notice tone="bad">{error}</Notice>}
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => show(copy.id)}>Show offline version</Button>
        {original && <Button onClick={() => show(original.id)}>Show synced version</Button>}
      </div>
      <div className="flex flex-wrap gap-2">
        {original && (
          <>
            <Button disabled={off} onClick={act(keepMine(copy, original))}>
              Keep offline version
            </Button>
            <Button disabled={off} onClick={act(keepTheirs(copy))}>
              Keep synced version
            </Button>
          </>
        )}
        <Button disabled={off} onClick={act(keepBoth(copy))}>
          {original ? 'Keep both' : 'Keep it'}
        </Button>
      </div>
    </li>
  );
}

const NOTE: Record<SyncNote['kind'], (name: string) => string> = {
  copy: (name) => `“${name}” was changed in two places. Both versions are kept.`,
  'copy-of-deleted': (name) =>
    `“${name}” was deleted on another device after you changed it here. Your version is kept as a new item.`,
  'edit-won': (name) =>
    `“${name}” was changed on another device, so your older change to it, such as deleting it, was not applied.`,
  'name-lost': (name) =>
    `A folder or tag was changed in two places. The server's version stays; yours was “${name}”.`,
  'folder-kept': (name) =>
    `The folder “${name}” was not deleted, because another device put something into it.`,
  'tag-kept': (name) => `The tag “${name}” was not deleted, because another device uses it.`,
  'moved-up': (name) =>
    `The folder “${name}” is at the top level now, because its place no longer exists.`,
};

function Notes() {
  const { notes } = useVaultData();
  if (notes.length === 0) return null;
  return (
    <Block title="What syncing decided" text="Shown until the vault locks.">
      <ul className="flex list-disc flex-col gap-1.5 pl-5 text-sm">
        {notes.map(({ kind, name }, index) => (
          <li key={index}>{NOTE[kind](name)}</li>
        ))}
      </ul>
    </Block>
  );
}

function OfflineCopySetting() {
  const session = useSession();
  const { store, offline, lastSyncedAt, pending } = useVaultData();
  const { busy, error, run } = useAction();
  const [isNew, setIsNew] = useState(false);
  const [opensAlone, setOpensAlone] = useState<boolean>();
  useEffect(() => {
    if (offline) void installShell().then(setOpensAlone);
  }, [offline]);
  const turnOn = async () => {
    await store.useCopy(await createCopy(session));
    setIsNew(true);
  };
  const turnOff = async () => {
    await deleteCopy(session.vault.id);
    await store.useCopy(undefined);
    setIsNew(false);
    await removeShell();
  };
  return (
    <Block
      title={
        !offline
          ? 'Offline use is off on this device'
          : lastSyncedAt
            ? 'This device works offline'
            : 'The copy on this device is not complete yet'
      }
      text={
        <>
          With it, an encrypted copy of the vault stays on this device. You can open and change your
          items without a connection, and the changes are sent later. Your email address and
          settings are in the copy unencrypted. Whoever gets the files of this computer can try to
          guess your master password, so use this only on your own devices and with a strong master
          password.
        </>
      }
    >
      {error && (
        <div className="mb-3">
          <Notice tone="bad">{error}</Notice>
        </div>
      )}
      {offline && opensAlone === false && (
        <div className="mb-3">
          <Notice tone="warn">
            This browser could not keep the program itself, so the vault works offline only while
            this tab stays open. After closing it, you need the server again.
          </Notice>
        </div>
      )}
      {!offline ? (
        <Button variant="primary" disabled={busy} onClick={() => void run(turnOn)}>
          {busy ? 'Saving a copy' : 'Turn on offline use'}
        </Button>
      ) : pending.size > 0 ? (
        <ConfirmButton
          title="Delete the copy and the waiting changes?"
          text={`${changes(pending.size)} made on this device will be lost, because the server does not have them yet. This cannot be undone.`}
          confirm="Delete copy and changes"
          onConfirm={turnOff}
        >
          Turn off and delete the copy
        </ConfirmButton>
      ) : (
        <Button disabled={busy} onClick={() => void run(turnOff)}>
          Turn off and delete the copy
        </Button>
      )}
      {isNew && (
        <p role="status" className="mt-3 text-sm text-ink-muted">
          Signing out deletes the copy again. Locking keeps it.
        </p>
      )}
    </Block>
  );
}
