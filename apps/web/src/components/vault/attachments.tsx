'use client';
import type { VaultKey } from '@vaultx/crypto';
import { Button, Notice } from '@vaultx/ui';
import { MAX_ATTACHMENTS_PER_ITEM } from '@vaultx/validation';
import { errorText, type VaultItem } from '@vaultx/vault-client';
import { Download, Paperclip, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import {
  downloadFile,
  type ReadSegment,
  saveFile,
  sizeText,
  uploadFile,
  type VaultFile,
} from '@/lib/files';
import { useFiles } from '@/lib/use-files';
import { useVaultKey } from '@/lib/vault';
import { useVaultData } from '@/lib/vault-data';
import { ConfirmButton } from './confirm';

/** One transfer at a time. It ends when the page that shows it is closed or the vault locks. */
function useTransfer() {
  const [active, setActive] = useState<{ label: string; done: number }>();
  const [error, setError] = useState<string>();
  const controller = useRef<AbortController>(undefined);
  useEffect(() => () => controller.current?.abort(), []);
  const run = async (
    label: string,
    work: (progress: { signal: AbortSignal; onProgress: (done: number) => void }) => Promise<void>,
  ) => {
    const current = new AbortController();
    controller.current = current;
    setError(undefined);
    setActive({ label, done: 0 });
    try {
      await work({
        signal: current.signal,
        onProgress: (done) => setActive({ label, done }),
      });
    } catch (failure) {
      if (!current.signal.aborted) setError(errorText(failure));
    } finally {
      setActive(undefined);
    }
  };
  const stop = () => controller.current?.abort();
  const status = (
    <>
      {error && <Notice tone="bad">{error}</Notice>}
      {active && (
        <div className="flex items-center gap-3 text-sm">
          <div className="min-w-0 flex-1">
            <p className="truncate">{active.label}</p>
            <progress aria-label={active.label} max={1} value={active.done} className="w-full" />
          </div>
          <Button onClick={stop}>Stop</Button>
        </div>
      )}
    </>
  );
  return { busy: active !== undefined, run, setError, status };
}

export function Attachments({ item }: { item: VaultItem }) {
  const key = useVaultKey();
  const { writable, pending, stale } = useVaultData();
  const { opened, error, reload } = useFiles();
  const transfer = useTransfer();
  const input = useRef<HTMLInputElement>(null);
  const files = opened?.files.filter(({ itemId }) => itemId === item.id) ?? [];
  // The server has to know the item first.
  const isWaiting = stale || pending.has(item.id);

  const add = (chosen: File[]) => {
    const { from } = opened ?? {};
    if (!from) return;
    const isLarge = chosen.some(({ size }) => size > from.maxFileBytes);
    if (isLarge) {
      transfer.setError(`A file can have up to ${sizeText(from.maxFileBytes)}.`);
      return;
    }
    void transfer.run(
      chosen.length === 1 ? `Uploading ${chosen[0]?.name}` : `Uploading ${chosen.length} files`,
      async ({ signal, onProgress }) => {
        try {
          for (const [index, file] of chosen.entries()) {
            await uploadFile(key, item.id, file, {
              signal,
              onProgress: (done) => onProgress((index + done) / chosen.length),
            });
          }
        } finally {
          await reload();
        }
      },
    );
  };

  if (error && !opened) {
    return <p className="text-sm text-ink-muted">Files cannot be shown without the server.</p>;
  }
  const canAdd = writable && !item.trashedAt && files.length < MAX_ATTACHMENTS_PER_ITEM;
  return (
    <section aria-label="Files" className="flex flex-col gap-3">
      {(files.length > 0 || canAdd) && <h3 className="text-sm font-semibold">Files</h3>}
      <FileList files={files} vaultKey={key} transfer={transfer}>
        {(file) => (
          <ConfirmButton
            variant="ghost"
            size="icon"
            aria-label={`Delete ${file.name}`}
            disabled={transfer.busy}
            title="Delete this file?"
            text={`“${file.name}” is removed from the server. Files do not go to the trash, so this cannot be undone.`}
            confirm="Delete file"
            onConfirm={async () => {
              await api.deleteAttachment(file.id);
              await reload();
            }}
          >
            <Trash2 aria-hidden />
          </ConfirmButton>
        )}
      </FileList>
      {transfer.status}
      {canAdd && (
        <>
          <input
            ref={input}
            type="file"
            multiple
            hidden
            aria-label="Choose files"
            onChange={(event) => {
              const chosen = [...(event.target.files ?? [])];
              event.target.value = '';
              if (chosen.length > 0) add(chosen);
            }}
          />
          <div className="flex flex-wrap items-center gap-3">
            <Button
              disabled={transfer.busy || !opened || isWaiting}
              onClick={() => input.current?.click()}
            >
              <Paperclip aria-hidden />
              Add files
            </Button>
            <p className="text-sm text-ink-muted">
              {isWaiting
                ? 'Files can be added when this item is on the server.'
                : 'Encrypted on this device. The server sees only the size.'}
            </p>
          </div>
        </>
      )}
    </section>
  );
}

export function FileList({
  files,
  vaultKey,
  transfer,
  readSegment,
  children,
}: {
  files: VaultFile[];
  vaultKey: VaultKey;
  transfer: Pick<ReturnType<typeof useTransfer>, 'busy' | 'run'>;
  readSegment?: ReadSegment;
  children?: (file: VaultFile) => React.ReactNode;
}) {
  if (files.length === 0) return null;
  return (
    <ul className="divide-y divide-line rounded-lg border border-line">
      {files.map((file) => (
        <li key={file.id} className="flex items-center gap-2 py-1.5 pr-2 pl-4 text-sm">
          <div className="min-w-0 flex-1">
            <p className="break-all">{file.name}</p>
            <p className="text-xs text-ink-muted">{sizeText(file.size)}</p>
          </div>
          <Button
            variant="ghost"
            size="icon"
            aria-label={`Download ${file.name}`}
            disabled={transfer.busy}
            onClick={() =>
              void transfer.run(`Downloading ${file.name}`, async (progress) =>
                saveFile(await downloadFile(vaultKey, file, progress, readSegment), file.name),
              )
            }
          >
            <Download aria-hidden />
          </Button>
          {children?.(file)}
        </li>
      ))}
    </ul>
  );
}
export { useTransfer };
