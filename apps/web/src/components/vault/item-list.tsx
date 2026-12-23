'use client';
import { VAULT_ITEM_TYPES } from '@vaultx/shared-types';
import { Button, cn, EmptyState, Notice, SelectField, TextField } from '@vaultx/ui';
import { MAX_CHANGES } from '@vaultx/validation';
import { Search, Star } from 'lucide-react';
import { type DragEvent, type ReactNode, useMemo, useState } from 'react';
import {
  accountOf,
  byName,
  type Edit,
  folderName,
  folderTree,
  patchItem,
  searchItems,
  type Sort,
  SORTS,
  typeLabel,
  type VaultItem,
  websiteOf,
} from '@vaultx/vault-client';
import { typeIcon } from '@/lib/navigation';
import type { NavItem } from '@/lib/navigation';
import { useAction } from '@/lib/use-action';
import { useVaultData } from '@/lib/vault-data';
import { ConfirmButton } from './confirm';
import { useItemPanel } from './item-panel';

/** Rows drawn at once. More follow on request, so that large vaults stay quick. */
const STEP = 200;
type Column = 'category' | 'account' | 'website' | 'folder' | 'date';
/** By the width of the table, not of the window: on the folder page it has less room. */
const COLUMNS: { key: Column; label: string; className: string }[] = [
  { key: 'account', label: 'Account', className: 'hidden @xl:table-cell' },
  { key: 'website', label: 'Website', className: 'hidden @2xl:table-cell' },
  { key: 'folder', label: 'Folder', className: 'hidden @3xl:table-cell' },
  { key: 'category', label: 'Category', className: 'hidden @4xl:table-cell' },
  { key: 'date', label: 'Last updated', className: 'hidden w-32 @md:table-cell' },
];
export const DRAG_TYPE = 'application/x-vaultx-items';

export function ItemList({
  items,
  empty,
  itemType,
  trash = false,
  showFolder = true,
}: {
  items: VaultItem[];
  empty: Pick<NavItem, 'icon'> & { title: string; text: string };
  itemType?: NavItem['itemType'];
  trash?: boolean;
  /** Not on the folder page, where it would be the same in each row. */
  showFolder?: boolean;
}) {
  const data = useVaultData();
  const { folders, tags, writable } = data;
  const { show } = useItemPanel();
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<Sort>('name');
  const [type, setType] = useState('');
  const [folder, setFolder] = useState('');
  const [tag, setTag] = useState('');
  const [limit, setLimit] = useState(STEP);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());

  const found = useMemo(() => {
    const kept = items.filter(
      ({ content }) =>
        (!type || content.type === type) &&
        (!folder || content.folderId === folder) &&
        (!tag || content.tagIds.includes(tag)),
    );
    return searchItems(kept, query, { folders, tags }).sort(SORTS[sort].compare);
  }, [items, query, type, folder, tag, sort, folders, tags]);
  // What is not listed any more must not be changed by accident.
  const chosen = found.filter(({ id }) => selected.has(id));

  if (items.length === 0) {
    return (
      <div className="rounded-lg border border-line bg-surface">
        <EmptyState icon={empty.icon} title={empty.title}>
          {empty.text}
        </EmptyState>
      </div>
    );
  }

  const toggle = (id: string) => {
    const next = new Set(selected);
    if (!next.delete(id)) next.add(id);
    setSelected(next);
  };
  const drag = (event: DragEvent, id: string) => {
    // Only ids, because other programs can read what is dragged.
    const ids = selected.has(id) ? chosen.map((item) => item.id) : [id];
    event.dataTransfer.setData(DRAG_TYPE, JSON.stringify(ids));
    event.dataTransfer.effectAllowed = 'move';
  };
  const columns = COLUMNS.filter(
    ({ key }) => (key !== 'category' || !itemType) && (key !== 'folder' || showFolder),
  );
  const cells: Record<Column, (item: VaultItem) => string> = {
    category: ({ content }) => typeLabel(content.type),
    account: accountOf,
    website: websiteOf,
    folder: ({ content }) => folderName(folders, content.folderId),
    date: ({ trashedAt, content }) =>
      new Date(trashedAt ?? content.modifiedAt).toLocaleDateString(),
  };

  return (
    <>
      <div className="mb-3 flex flex-wrap items-end gap-2">
        <div className="min-w-48 flex-1">
          <TextField
            label="Search in this list"
            type="search"
            autoComplete="off"
            spellCheck={false}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className="h-9"
          />
        </div>
        {!itemType && (
          <SelectField
            label="Category"
            value={type}
            onChange={setType}
            options={[
              ['', 'All'],
              ...VAULT_ITEM_TYPES.map((value) => [value, typeLabel(value)] as const),
            ]}
          />
        )}
        {showFolder && folders.size > 0 && (
          <SelectField
            label="Folder"
            value={folder}
            onChange={setFolder}
            options={[
              ['', 'All'],
              ...folderTree(folders).map((entry) => [entry.folder.id, entry.path] as const),
            ]}
            className="max-w-44"
          />
        )}
        {tags.size > 0 && (
          <SelectField
            label="Tag"
            value={tag}
            onChange={setTag}
            options={[
              ['', 'All'],
              ...[...tags.values()]
                .sort((a, b) => byName(a.content.name, b.content.name))
                .map(({ id, content }) => [id, content.name] as const),
            ]}
            className="max-w-44"
          />
        )}
        <SelectField
          label="Sort by"
          value={sort}
          onChange={(value) => setSort(value as Sort)}
          options={Object.entries(SORTS).map(([value, { label }]) => [value, label] as const)}
        />
      </div>
      {chosen.length > 0 && (
        <BulkBar items={chosen} trash={trash} onDone={() => setSelected(new Set())} />
      )}
      <div className="@container overflow-hidden rounded-lg border border-line bg-surface">
        <table className="w-full table-fixed text-left text-sm">
          <thead>
            <tr className="border-b border-line text-ink-muted">
              <th scope="col" className="w-11 py-2.5 pl-4">
                <input
                  type="checkbox"
                  aria-label="Select all"
                  className="block size-4 accent-accent"
                  checked={found.length > 0 && chosen.length === found.length}
                  onChange={(event) =>
                    setSelected(new Set(event.target.checked ? found.map(({ id }) => id) : []))
                  }
                />
              </th>
              <th scope="col" className="px-3 py-2.5 font-medium @xl:w-2/5">
                Name
              </th>
              {columns.map(({ key, label, className }) => (
                <th key={key} scope="col" className={cn('px-3 py-2.5 font-medium', className)}>
                  {key === 'date' && trash ? 'Deleted' : label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {found.slice(0, limit).map((item) => {
              const { id, content } = item;
              const Icon = typeIcon(content.type);
              return (
                <tr
                  key={id}
                  draggable={writable && !trash}
                  onDragStart={(event) => drag(event, id)}
                  className="hover:bg-hover"
                >
                  <td className="w-11 pl-4">
                    <input
                      type="checkbox"
                      aria-label={`Select ${content.title}`}
                      className="block size-4 accent-accent"
                      checked={selected.has(id)}
                      onChange={() => toggle(id)}
                    />
                  </td>
                  <td className="px-3">
                    <button
                      type="button"
                      onClick={() => show(id)}
                      className="flex max-w-full items-center gap-2.5 py-2.5 text-left"
                    >
                      {Icon && <Icon aria-hidden className="size-4 shrink-0 text-ink-muted" />}
                      <span className="min-w-0">
                        <span className="block truncate font-medium">
                          {content.title}
                          {content.favourite && (
                            <Star
                              aria-label="Favourite"
                              className="ml-1.5 inline size-3.5 fill-current align-[-2px] text-warn"
                            />
                          )}
                        </span>
                        <span className="block truncate text-ink-muted @xl:hidden">
                          {accountOf(item) || websiteOf(item) || typeLabel(content.type)}
                        </span>
                      </span>
                    </button>
                  </td>
                  {columns.map(({ key, className }) => (
                    <td key={key} className={cn('truncate px-3 text-ink-muted', className)}>
                      {cells[key](item)}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
        {found.length === 0 && (
          <EmptyState icon={Search} title="Nothing found" className="py-10">
            Passwords and notes are not searched.
          </EmptyState>
        )}
      </div>
      <div className="mt-3 flex items-center gap-3 text-sm text-ink-muted">
        <p role="status">
          {found.length === 1 ? '1 item' : `${found.length} items`}
          {found.length > limit && `, the first ${limit} are shown`}
        </p>
        {found.length > limit && (
          <Button onClick={() => setLimit(limit + STEP)}>Show {STEP} more</Button>
        )}
      </div>
    </>
  );
}

function BulkBar({
  items,
  trash,
  onDone,
}: {
  items: VaultItem[];
  trash: boolean;
  onDone: () => void;
}) {
  const { store, folders, tags, writable } = useVaultData();
  const { busy, error, run } = useAction();
  const off = busy || !writable;
  const save = async (edits: Edit[]) => {
    await store.save(edits);
    onDone();
  };
  const each = (op: 'trash-item' | 'restore-item' | 'purge-item') =>
    save(items.map(({ id }) => ({ op, id })));
  const patch = (create: (item: VaultItem) => Edit) => void run(() => save(items.map(create)));
  const button = (label: string, action: () => void): ReactNode => (
    <Button disabled={off} onClick={action}>
      {label}
    </Button>
  );
  return (
    <div
      role="group"
      aria-label="Selected items"
      className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-line bg-surface p-2"
    >
      <span className="px-2 text-sm font-medium">{items.length} selected</span>
      {trash ? (
        <>
          {button('Restore', () => void run(() => each('restore-item')))}
          <ConfirmButton
            variant="danger"
            disabled={off}
            title={
              items.length === 1
                ? 'Delete 1 item for good?'
                : `Delete ${items.length} items for good?`
            }
            text="They are removed from the server together with their password history. This cannot be undone."
            confirm="Delete for good"
            onConfirm={() => each('purge-item')}
          >
            Delete for good
          </ConfirmButton>
        </>
      ) : (
        <>
          <SelectField
            label="Move to folder"
            hideLabel
            disabled={off}
            value="none"
            onChange={(id) => patch((item) => patchItem(item, { folderId: id || null }))}
            options={[
              ['none', 'Move to folder'],
              ['', 'No folder'],
              ...folderTree(folders).map(({ folder, path }) => [folder.id, path] as const),
            ]}
            className="max-w-44"
          />
          {tags.size > 0 && (
            <SelectField
              label="Add tag"
              hideLabel
              disabled={off}
              value="none"
              onChange={(id) =>
                patch((item) =>
                  patchItem(item, { tagIds: [...new Set([...item.content.tagIds, id])] }),
                )
              }
              options={[
                ['none', 'Add tag'],
                ...[...tags.values()].map(({ id, content }) => [id, content.name] as const),
              ]}
              className="max-w-44"
            />
          )}
          {button('Add to favourites', () => patch((item) => patchItem(item, { favourite: true })))}
          {button('Move to trash', () => void run(() => each('trash-item')))}
        </>
      )}
      {error && (
        <div className="w-full">
          <Notice tone="bad">
            {error}
            {items.length > MAX_CHANGES && ' A part of the items may already be changed.'}
          </Notice>
        </div>
      )}
    </div>
  );
}
