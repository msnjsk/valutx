'use client';
import {
  Button,
  cn,
  Dialog,
  DialogContent,
  Notice,
  Panel,
  SelectField,
  TextField,
} from '@vaultx/ui';
import { MAX_NAME_LENGTH } from '@vaultx/validation';
import { Folder, FolderInput, FolderPlus, Pencil, Plus, Tag, Trash2 } from 'lucide-react';
import { type DragEvent, type ReactNode, useMemo, useState } from 'react';
import { Form } from '@/components/account/form';
import { byName, folderPath, folderTree, patchItem, removeFolder, removeTag } from '@/lib/items';
import { useAction } from '@/lib/use-action';
import { useVaultData } from '@/lib/vault-data';
import type { VaultFolder, VaultTag } from '@/lib/vault-store';
import { ConfirmButton } from './confirm';
import { WhenLoaded } from './data-notice';
import { DRAG_TYPE, ItemList } from './item-list';

/** `null` is the part of the vault without a folder. */
type Place = string | null;

export function Folders() {
  return (
    <WhenLoaded>
      <FoldersPage />
    </WhenLoaded>
  );
}

function FoldersPage() {
  const data = useVaultData();
  const { items, folders, store, writable } = data;
  const [chosen, setChosen] = useState<Place>(null);
  const { error, run } = useAction();
  // The folder may be gone, deleted here or on another device.
  const current = chosen ? folders.get(chosen) : undefined;
  const place: Place = current?.id ?? null;

  const { shown, counts } = useMemo(() => {
    const live = [...items.values()].filter(({ trashedAt }) => !trashedAt);
    const placeOf = (id: Place): Place => (id && folders.has(id) ? id : null);
    const counts = new Map<Place, number>();
    for (const { content } of live) {
      const at = placeOf(content.folderId);
      counts.set(at, (counts.get(at) ?? 0) + 1);
    }
    return { shown: live.filter(({ content }) => placeOf(content.folderId) === place), counts };
  }, [items, folders, place]);

  const drop = (target: Place) => (ids: string[]) =>
    void run(async () => {
      const moved = ids.flatMap((id) => items.get(id) ?? []);
      const edits = moved
        .filter(({ content }) => content.folderId !== target)
        .map((item) => patchItem(item, { folderId: target }));
      if (edits.length > 0) await store.save(edits);
    });

  return (
    <div className="grid items-start gap-5 lg:grid-cols-[17rem_1fr]">
      <div className="flex flex-col gap-5">
        <Panel title="Folders">
          <ul className="p-1.5">
            <Row
              name="No folder"
              active={place === null}
              count={counts.get(null) ?? 0}
              onChoose={() => setChosen(null)}
              onItems={drop(null)}
            />
            {folderTree(folders).map(({ folder, depth }) => (
              <Row
                key={folder.id}
                name={folder.content.name}
                depth={depth}
                active={place === folder.id}
                count={counts.get(folder.id) ?? 0}
                onChoose={() => setChosen(folder.id)}
                onItems={drop(folder.id)}
              />
            ))}
          </ul>
          <div className="border-t border-line p-2">
            <FolderDialog
              parentId={place}
              onSaved={setChosen}
              trigger={(open) => (
                <Button variant="ghost" disabled={!writable} onClick={open}>
                  <FolderPlus aria-hidden />
                  {current ? 'New subfolder' : 'New folder'}
                </Button>
              )}
            />
          </div>
        </Panel>
        <Tags />
      </div>
      <section aria-label={current?.content.name ?? 'No folder'} className="min-w-0">
        {error && (
          <div className="mb-3">
            <Notice tone="bad">{error}</Notice>
          </div>
        )}
        {current && (
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <h2 className="mr-auto font-semibold break-words">
              {folderPath(folders, current.id)
                .map(({ content }) => content.name)
                .join(' / ')}
            </h2>
            <FolderDialog
              key={current.id}
              folder={current}
              parentId={current.content.parentId}
              onSaved={setChosen}
              trigger={(open) => (
                <Button disabled={!writable} onClick={open}>
                  <Pencil aria-hidden />
                  Rename or move
                </Button>
              )}
            />
            <ConfirmButton
              disabled={!writable}
              title={`Delete the folder “${current.content.name}”?`}
              text="Only the folder is deleted. Its items and subfolders move one level up."
              confirm="Delete folder"
              onConfirm={() => store.save(removeFolder(data, current))}
            >
              <Trash2 aria-hidden />
              Delete folder
            </ConfirmButton>
          </div>
        )}
        <ItemList
          key={place}
          items={shown}
          showFolder={false}
          empty={{
            icon: FolderInput,
            title: current ? 'This folder is empty' : 'Every item is in a folder',
            text: 'Drag items onto a folder, or select them in a list and choose “Move to folder”.',
          }}
        />
      </section>
    </div>
  );
}

function Row({
  name,
  depth = 0,
  active,
  count,
  onChoose,
  onItems,
}: {
  name: string;
  depth?: number;
  active: boolean;
  count: number;
  onChoose: () => void;
  onItems: (ids: string[]) => void;
}) {
  const [over, setOver] = useState(false);
  const accepts = (event: DragEvent) => event.dataTransfer.types.includes(DRAG_TYPE);
  return (
    <li
      onDragOver={(event) => {
        if (!accepts(event)) return;
        event.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        setOver(false);
        if (!accepts(event)) return;
        event.preventDefault();
        const ids: unknown = JSON.parse(event.dataTransfer.getData(DRAG_TYPE));
        if (Array.isArray(ids)) onItems(ids.filter((id) => typeof id === 'string'));
      }}
    >
      <button
        type="button"
        aria-current={active || undefined}
        onClick={onChoose}
        style={{ paddingLeft: `${0.5 + depth}rem` }}
        className={cn(
          'flex h-8 w-full items-center gap-2 rounded-md pr-2 text-left text-sm text-ink-muted hover:bg-hover hover:text-ink',
          active && 'bg-accent-soft font-medium text-accent-ink hover:bg-accent-soft',
          over && 'outline-2 outline-accent',
        )}
      >
        <Folder aria-hidden className="size-4 shrink-0" />
        <span className="min-w-0 flex-1 truncate">{name}</span>
        <span className="text-xs tabular-nums">{count}</span>
      </button>
    </li>
  );
}

function FolderDialog({
  folder,
  parentId,
  onSaved,
  trigger,
}: {
  folder?: VaultFolder;
  parentId: Place;
  onSaved: (id: string) => void;
  trigger: (open: () => void) => ReactNode;
}) {
  const { folders } = useVaultData();
  // Not into itself or into a folder below it.
  const parents = folderTree(folders).filter(
    (entry) => !folder || !folderPath(folders, entry.folder.id).includes(folder),
  );
  const [parent, setParent] = useState(parentId ?? '');
  return (
    <NameDialog
      title={folder ? 'Rename or move folder' : 'New folder'}
      initial={folder?.content.name ?? ''}
      trigger={trigger}
      onOpen={() => setParent(parentId ?? '')}
      onSave={async (store, name) => {
        const id = folder?.id ?? crypto.randomUUID();
        await store.save([
          {
            op: 'put-folder',
            id,
            basedOn: folder?.revision ?? 0,
            content: { name, parentId: parent || null },
          },
        ]);
        onSaved(id);
      }}
    >
      <SelectField
        label="Inside"
        value={parent}
        onChange={setParent}
        options={[
          ['', 'Top level'],
          ...parents.map((entry) => [entry.folder.id, entry.path] as const),
        ]}
      />
    </NameDialog>
  );
}

function NameDialog({
  title,
  initial,
  trigger,
  onOpen,
  onSave,
  children,
}: {
  title: string;
  initial: string;
  trigger: (open: () => void) => ReactNode;
  onOpen?: () => void;
  onSave: (store: ReturnType<typeof useVaultData>['store'], name: string) => Promise<void>;
  children?: ReactNode;
}) {
  const { store } = useVaultData();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(initial);
  const { busy, error, setError, run } = useAction();
  const start = () => {
    setName(initial);
    setError(undefined);
    onOpen?.();
    setOpen(true);
  };
  const save = async () => {
    await onSave(store, name);
    setOpen(false);
  };
  return (
    <>
      {trigger(start)}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent label={title} className="p-5">
          <p aria-hidden className="mb-4 font-semibold">
            {title}
          </p>
          <Form
            busy={busy}
            error={error}
            submit="Save"
            onSubmit={() => void run(save)}
            secondary={<Button onClick={() => setOpen(false)}>Cancel</Button>}
          >
            <TextField
              label="Name"
              required
              autoFocus
              autoComplete="off"
              maxLength={MAX_NAME_LENGTH}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
            {children}
          </Form>
        </DialogContent>
      </Dialog>
    </>
  );
}

function Tags() {
  const data = useVaultData();
  const { tags, store, writable } = data;
  const save = async (tag: VaultTag | undefined, name: string) =>
    store.save([
      {
        op: 'put-tag',
        id: tag?.id ?? crypto.randomUUID(),
        basedOn: tag?.revision ?? 0,
        content: { name },
      },
    ]);
  return (
    <Panel title="Tags">
      {tags.size === 0 && (
        <p className="px-4 py-3 text-sm text-ink-muted">
          An item is in one folder but can have many tags.
        </p>
      )}
      <ul className="p-1.5 empty:hidden">
        {[...tags.values()]
          .sort((a, b) => byName(a.content.name, b.content.name))
          .map((tag) => (
            <li key={tag.id} className="flex items-center gap-2 pl-2 text-sm">
              <Tag aria-hidden className="size-4 shrink-0 text-ink-muted" />
              <span className="min-w-0 flex-1 truncate">{tag.content.name}</span>
              <NameDialog
                title="Rename tag"
                initial={tag.content.name}
                onSave={(_store, name) => save(tag, name)}
                trigger={(open) => (
                  <Button
                    variant="ghost"
                    size="icon"
                    disabled={!writable}
                    aria-label={`Rename tag ${tag.content.name}`}
                    onClick={open}
                  >
                    <Pencil aria-hidden />
                  </Button>
                )}
              />
              <ConfirmButton
                variant="ghost"
                size="icon"
                disabled={!writable}
                aria-label={`Delete tag ${tag.content.name}`}
                title={`Delete the tag “${tag.content.name}”?`}
                text="It is removed from all items. The items stay."
                confirm="Delete tag"
                onConfirm={() => store.save(removeTag(data, tag.id))}
              >
                <Trash2 aria-hidden />
              </ConfirmButton>
            </li>
          ))}
      </ul>
      <div className="border-t border-line p-2">
        <NameDialog
          title="New tag"
          initial=""
          onSave={(_store, name) => save(undefined, name)}
          trigger={(open) => (
            <Button variant="ghost" disabled={!writable} onClick={open}>
              <Plus aria-hidden />
              New tag
            </Button>
          )}
        />
      </div>
    </Panel>
  );
}
