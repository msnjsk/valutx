'use client';
import { Button, Notice } from '@vaultx/ui';
import { passwordFieldOf } from '@vaultx/validation';
import { CopyPlus, History, Pencil, RotateCcw, Star, Trash2 } from 'lucide-react';
import { type ReactNode, useCallback, useEffect, useState } from 'react';
import { ADVICE } from '@/lib/advice';
import { api } from '@/lib/api';
import {
  draftOf,
  folderName,
  type HistoryEntry,
  patchItem,
  typeLabel,
  type VaultItem,
  without,
} from '@vaultx/vault-client';
import { useAction } from '@/lib/use-action';
import { useVaultData } from '@/lib/vault-data';
import { useVaultHealth } from '@/lib/vault-health';
import { ConfirmButton } from './confirm';
import { Attachments } from './attachments';
import { CopyButton } from './copy-button';
import { Dots, ItemFields, RevealButton, Row } from './item-fields';
import { ShareButton } from './share-form';

export const dateTime = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

export function ItemView({
  item,
  onEdit,
  onShow,
}: {
  item: VaultItem;
  onEdit: () => void;
  onShow: (id: string) => void;
}) {
  const { store, folders, tags, writable } = useVaultData();
  const { report } = useVaultHealth();
  const { busy, error, run } = useAction();
  const { content, trashedAt } = item;
  const problems = report?.byItem.get(item.id) ?? [];
  const act = (action: () => Promise<void>) => () => void run(action);
  const tagNames = content.tagIds.flatMap((id) => tags.get(id)?.content.name ?? []);
  const folder = folderName(folders, content.folderId);
  const off = busy || !writable;

  const duplicate = async () => {
    const id = crypto.randomUUID();
    const title = `${content.title.slice(0, 190)} (copy)`;
    const copy = { ...without(draftOf(item), 'conflictOf'), title, favourite: false };
    await store.save([{ op: 'put-item', id, basedOn: 0, content: copy }]);
    onShow(id);
  };

  return (
    <div className="flex flex-col gap-5">
      {trashedAt ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="primary"
            disabled={off}
            onClick={act(() => store.save([{ op: 'restore-item', id: item.id }]))}
          >
            <RotateCcw aria-hidden />
            Restore
          </Button>
          <ConfirmButton
            variant="danger"
            disabled={off}
            title="Delete this item for good?"
            text={`“${content.title}” and its password history are removed from the server. This cannot be undone.`}
            confirm="Delete for good"
            onConfirm={() => store.save([{ op: 'purge-item', id: item.id }])}
          >
            Delete for good
          </ConfirmButton>
          <p className="w-full text-sm text-ink-muted">In the trash since {dateTime(trashedAt)}.</p>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="primary" disabled={off} onClick={onEdit}>
            <Pencil aria-hidden />
            Edit
          </Button>
          <Button
            disabled={off}
            aria-pressed={content.favourite}
            onClick={act(() => store.save([patchItem(item, { favourite: !content.favourite })]))}
          >
            <Star aria-hidden className={content.favourite ? 'fill-current text-warn' : ''} />
            Favourite
          </Button>
          <Button disabled={off} onClick={act(duplicate)}>
            <CopyPlus aria-hidden />
            Duplicate
          </Button>
          <ShareButton items={[item]} disabled={off} />
          <Button
            disabled={off}
            onClick={act(() => store.save([{ op: 'trash-item', id: item.id }]))}
          >
            <Trash2 aria-hidden />
            Move to trash
          </Button>
        </div>
      )}
      {error && <Notice tone="bad">{error}</Notice>}

      {problems.length > 0 && (
        <Notice tone="warn">
          {problems.map((problem) => (
            <span key={problem} className="block">
              {ADVICE[problem].onItem}
            </span>
          ))}
        </Notice>
      )}

      <dl className="divide-y divide-line rounded-lg border border-line">
        <ItemFields item={content} />
        <Row label="Category">{typeLabel(content.type)}</Row>
        <Row label="Folder">{folder || 'No folder'}</Row>
        {tagNames.length > 0 && <Row label="Tags">{tagNames.join(', ')}</Row>}
      </dl>
      <Attachments item={item} />
      {passwordFieldOf(content.type) && <PasswordHistory item={item} />}
      <p className="text-sm text-ink-muted">
        Created {dateTime(item.createdAt)}. Last updated {dateTime(content.modifiedAt)}.
        {content.passwordChangedAt &&
          ` Password last changed ${dateTime(content.passwordChangedAt)}.`}
      </p>
    </div>
  );
}

function PasswordHistory({ item }: { item: VaultItem }) {
  const { store, writable } = useVaultData();
  const [open, setOpen] = useState(false);
  const [history, setHistory] = useState<{ entries: HistoryEntry[]; unreadable: number }>();
  const { busy, error, run } = useAction();
  const { id, revision } = item;
  const load = useCallback(async () => setHistory(await store.history(id)), [store, id]);
  useEffect(() => {
    // Again after each change of the item, which can add an entry.
    if (open) void run(load);
  }, [open, load, run, revision]);

  if (!open) {
    return (
      <Button className="self-start" onClick={() => setOpen(true)}>
        <History aria-hidden />
        Show password history
      </Button>
    );
  }
  const forget = async (entry?: string) => {
    await api.forgetPasswords(id, entry);
    await load();
  };
  const restore = (password: string) => {
    const field = passwordFieldOf(item.content.type);
    if (!field) return;
    const values = { ...item.content.values, [field]: password };
    void run(() => store.save([patchItem(item, { values })]));
  };
  return (
    <section aria-label="Password history" className="flex flex-col gap-3">
      <h3 className="text-sm font-semibold">Password history</h3>
      {error && <Notice tone="bad">{error}</Notice>}
      {history?.unreadable ? (
        <Notice tone="warn">Entries that could not be opened: {history.unreadable}.</Notice>
      ) : null}
      {history?.entries.length === 0 && (
        <p className="text-sm text-ink-muted">No earlier passwords.</p>
      )}
      {history && history.entries.length > 0 && (
        <>
          <ul className="divide-y divide-line rounded-lg border border-line">
            {history.entries.map((entry) => (
              <OldPassword key={entry.id} entry={entry}>
                {!item.trashedAt && (
                  <Button
                    variant="ghost"
                    disabled={busy || !writable}
                    onClick={() => restore(entry.password)}
                  >
                    Use again
                  </Button>
                )}
                <Button
                  variant="ghost"
                  size="icon"
                  disabled={busy}
                  aria-label="Delete this entry"
                  onClick={() => void run(() => forget(entry.id))}
                >
                  <Trash2 aria-hidden />
                </Button>
              </OldPassword>
            ))}
          </ul>
          <ConfirmButton
            className="self-start"
            title="Delete the password history?"
            text={`All earlier passwords of “${item.content.title}” are removed from the server. The current password stays. This cannot be undone.`}
            confirm="Delete history"
            onConfirm={() => forget()}
          >
            Delete history
          </ConfirmButton>
        </>
      )}
    </section>
  );
}

function OldPassword({ entry, children }: { entry: HistoryEntry; children: ReactNode }) {
  const [visible, setVisible] = useState(false);
  return (
    <li className="flex flex-wrap items-center gap-x-2 py-2 pr-2 pl-4">
      <div className="min-w-32 flex-1">
        <p className="font-mono text-sm break-all">{visible ? entry.password : <Dots />}</p>
        <p className="text-xs text-ink-muted">Until {dateTime(entry.replacedAt)}</p>
      </div>
      <div className="flex">
        <RevealButton label="earlier password" visible={visible} onChange={setVisible} />
        <CopyButton value={entry.password} label="earlier password" />
        {children}
      </div>
    </li>
  );
}
