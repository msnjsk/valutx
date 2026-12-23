'use client';
import type { VaultKey } from '@vaultx/crypto';
import { Button, Dialog, DialogClose, DialogContent, Notice, TextField } from '@vaultx/ui';
import {
  accountOf,
  errorText,
  folderName,
  searchItems,
  SORTS,
  typeLabel,
  type VaultStore,
} from '@vaultx/vault-client';
import { X } from 'lucide-react';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { FileList, useTransfer } from '@/components/vault/attachments';
import { ItemFields, Row } from '@/components/vault/item-fields';
import { api } from '@/lib/api';
import { openReleasedVault } from '@/lib/emergency';
import { readFiles, type VaultFile } from '@/lib/files';
import { useSession, useVaultKey } from '@/lib/vault';

/** Lives as long as the dialog. Closing it, or locking the own vault, drops everything. */
export function ReleasedVault({
  entryId,
  email,
  sealedPrivateKey,
  onClose,
}: {
  entryId: string;
  email: string;
  sealedPrivateKey: string;
  onClose: () => void;
}) {
  const session = useSession();
  const key = useVaultKey();
  const [opened, setOpened] = useState<{ store: VaultStore; vaultKey: VaultKey }>();
  const [files, setFiles] = useState<VaultFile[]>([]);
  const [error, setError] = useState<string>();
  useEffect(() => {
    let isActive = true;
    let store: VaultStore | undefined;
    const open = async () => {
      const result = await openReleasedVault(session, key, sealedPrivateKey, entryId);
      store = result.store;
      if (!isActive) {
        store.close();
        return;
      }
      setOpened(result);
      await store.load();
      const { attachments } = await api.releasedAttachments(entryId);
      const read = await readFiles(result.vaultKey, attachments);
      if (isActive) setFiles(read.files);
    };
    open().catch((failure: unknown) => isActive && setError(errorText(failure)));
    return () => {
      isActive = false;
      store?.close();
    };
    // The session is read again now and then. The vault does not open a second time for that.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, sealedPrivateKey, entryId]);
  const label = `Vault of ${email}`;
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent label={label} placement="right" className="sm:max-w-2xl">
        <div className="sticky top-0 z-10 flex items-center gap-2 border-b border-line bg-raised px-5 py-3">
          <p aria-hidden className="min-w-0 flex-1 truncate font-semibold">
            {label}
          </p>
          <DialogClose asChild>
            <Button variant="ghost" size="icon" aria-label="Close">
              <X aria-hidden />
            </Button>
          </DialogClose>
        </div>
        <div className="flex flex-col gap-4 p-5">
          {error && <Notice tone="bad">{error}</Notice>}
          {opened && <Content {...opened} files={files} entryId={entryId} />}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Content({
  store,
  vaultKey,
  files,
  entryId,
}: {
  store: VaultStore;
  vaultKey: VaultKey;
  files: VaultFile[];
  entryId: string;
}) {
  const snapshot = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot);
  const [query, setQuery] = useState('');
  const [shown, setShown] = useState<string>();
  const transfer = useTransfer();
  const { status, items, folders, unreadable } = snapshot;
  if (status === 'loading') return <p role="status">Opening the items</p>;
  if (status === 'failed') {
    return <Notice tone="bad">The items could not be loaded from the server.</Notice>;
  }
  const all = [...items.values()].filter(({ trashedAt }) => !trashedAt);
  const found = searchItems(all, query, snapshot).sort(SORTS.name.compare);
  return (
    <>
      <p className="text-sm text-ink-muted">
        You can read and copy. Items in the trash and earlier passwords are not shown.
      </p>
      {unreadable.size > 0 && (
        <Notice tone="warn">Entries that could not be opened: {unreadable.size}.</Notice>
      )}
      <TextField
        label="Search"
        type="search"
        autoComplete="off"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      {transfer.status}
      {found.length === 0 && <p className="text-sm text-ink-muted">No items.</p>}
      <ul className="divide-y divide-line rounded-lg border border-line">
        {found.map((item) => {
          const { id, content } = item;
          const isOpen = shown === id;
          return (
            <li key={id}>
              <button
                type="button"
                aria-expanded={isOpen}
                onClick={() => setShown(isOpen ? undefined : id)}
                className="flex w-full items-baseline gap-3 px-4 py-2.5 text-left text-sm hover:bg-hover"
              >
                <span className="min-w-0 flex-1 truncate font-medium">{content.title}</span>
                <span className="max-w-[45%] truncate text-ink-muted">
                  {accountOf(item) || typeLabel(content.type)}
                </span>
              </button>
              {isOpen && (
                <div className="flex flex-col gap-3 px-4 pb-4">
                  <dl className="divide-y divide-line rounded-lg border border-line">
                    <ItemFields item={content} />
                    <Row label="Folder">{folderName(folders, content.folderId) || 'No folder'}</Row>
                  </dl>
                  <FileList
                    files={files.filter(({ itemId }) => itemId === id)}
                    vaultKey={vaultKey}
                    transfer={transfer}
                    readSegment={(file, index, length, signal) =>
                      api.readReleasedSegment(entryId, file, index, length, signal)
                    }
                  />
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
}
