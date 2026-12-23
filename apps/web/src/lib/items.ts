/** Reading and changing decrypted items. Runs on this device only. */
import type { VaultItemType } from '@vaultx/shared-types';
import { passwordFieldOf } from '@vaultx/validation';
import { ITEM_TYPE_NAV } from './navigation';
import { without } from './pending';
import type { Edit, ItemDraft, VaultFolder, VaultItem, VaultSnapshot } from './vault-store';

const LABELS: Record<VaultItemType, string> = {
  login: 'Login',
  'secure-note': 'Secure note',
  card: 'Card',
  identity: 'Identity',
  wifi: 'Wi-Fi',
  'api-credential': 'API credential',
  'software-license': 'Software license',
};
export const typeLabel = (type: VaultItemType) => LABELS[type];
export const typeIcon = (type: VaultItemType) =>
  ITEM_TYPE_NAV.find((entry) => entry.itemType === type)?.icon;

export const emptyDraft = (type: VaultItemType, folderId: string | null = null): ItemDraft => ({
  type,
  title: '',
  favourite: false,
  values: {},
  notes: '',
  customFields: [],
  folderId,
  tagIds: [],
});
export function draftOf({ content }: VaultItem): ItemDraft {
  return without(content, 'schemaVersion', 'modifiedAt', 'passwordChangedAt');
}

/** Only web addresses become links. */
export function webAddress(text: string | undefined): URL | undefined {
  if (!text) return undefined;
  const full = /^[a-z][a-z\d+.-]*:/i.test(text) && !/^[^/]+:\d+(\/|$)/.test(text);
  const address = full ? text : `https://${text}`;
  if (!URL.canParse(address)) return undefined;
  const url = new URL(address);
  return ['http:', 'https:'].includes(url.protocol) ? url : undefined;
}
export const websiteOf = ({ content }: VaultItem) =>
  webAddress(content.values['url'] ?? content.values['endpoint'])?.hostname.replace(/^www\./, '') ??
  '';
/** A second line that tells similar items apart. Never a secret. */
export function accountOf({ content: { values } }: VaultItem): string {
  const keys = ['username', 'email', 'cardholder', 'fullName', 'network', 'clientId'];
  return keys.map((key) => values[key]).find(Boolean) ?? '';
}

type Folders = ReadonlyMap<string, VaultFolder>;
/** From the top. Stops at a loop, which only a damaged vault can have. */
export function folderPath(folders: Folders, id: string | null): VaultFolder[] {
  const path: VaultFolder[] = [];
  for (let at = id ? folders.get(id) : undefined; at && !path.includes(at);) {
    path.unshift(at);
    at = at.content.parentId ? folders.get(at.content.parentId) : undefined;
  }
  return path;
}
export const folderName = (folders: Folders, id: string | null) =>
  folderPath(folders, id)
    .map(({ content }) => content.name)
    .join(' / ');
/** In the order of a tree, with the depth of each. */
export function folderTree(
  folders: Folders,
): { folder: VaultFolder; path: string; depth: number }[] {
  return [...folders.values()]
    .map((folder) => {
      const path = folderPath(folders, folder.id);
      const names = path.map(({ content }) => content.name);
      return { folder, names, path: names.join(' / '), depth: path.length - 1 };
    })
    .sort((a, b) => {
      const at = a.names.findIndex((name, index) => name !== b.names[index]);
      return at < 0
        ? a.names.length - b.names.length
        : byName(a.names[at] ?? '', b.names[at] ?? '');
    });
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
export const byName = (a: string, b: string) => collator.compare(a, b);
export const SORTS = {
  name: { label: 'Name', compare: (a, b) => byName(a.content.title, b.content.title) },
  changed: {
    label: 'Last updated',
    compare: (a, b) => b.content.modifiedAt.localeCompare(a.content.modifiedAt),
  },
  created: { label: 'Newest', compare: (a, b) => b.createdAt.localeCompare(a.createdAt) },
  type: {
    label: 'Category',
    compare: (a, b) =>
      byName(LABELS[a.content.type], LABELS[b.content.type]) ||
      byName(a.content.title, b.content.title),
  },
} satisfies Record<string, { label: string; compare: (a: VaultItem, b: VaultItem) => number }>;
export type Sort = keyof typeof SORTS;

/** Every word must occur somewhere. Passwords, notes and other secrets are not searched. */
export function searchItems(
  items: VaultItem[],
  query: string,
  { folders, tags }: Pick<VaultSnapshot, 'folders' | 'tags'>,
): VaultItem[] {
  const words = query.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return items;
  return items.filter((item) => {
    const { title, type, values, folderId, tagIds } = item.content;
    const text = [
      title,
      LABELS[type],
      values['url'],
      values['endpoint'],
      values['username'],
      values['email'],
      accountOf(item),
      folderName(folders, folderId),
      ...tagIds.map((id) => tags.get(id)?.content.name),
    ]
      .filter(Boolean)
      .join('\n')
      .toLocaleLowerCase();
    return words.every((word) => text.includes(word));
  });
}

/** Saves the item and keeps the password that it replaces. */
export function changeItem(item: VaultItem, content: ItemDraft, basedOn = item.revision): Edit {
  const field = passwordFieldOf(content.type);
  const old = field ? item.content.values[field] : undefined;
  const changed = field && old !== content.values[field];
  return { op: 'put-item', id: item.id, basedOn, content, oldPassword: changed ? old : undefined };
}
export const patchItem = (item: VaultItem, patch: Partial<ItemDraft>): Edit =>
  changeItem(item, { ...draftOf(item), ...patch });

/** Everything inside moves one level up, items in the trash too. The folder goes last. */
export function removeFolder({ items, folders }: VaultSnapshot, folder: VaultFolder): Edit[] {
  const { parentId } = folder.content;
  return [
    ...[...items.values()]
      .filter(({ content }) => content.folderId === folder.id)
      .map((item) => patchItem(item, { folderId: parentId })),
    ...[...folders.values()]
      .filter(({ content }) => content.parentId === folder.id)
      .map(({ id, content }): Edit => ({
        op: 'put-folder',
        id,
        content: { name: content.name, parentId },
      })),
    { op: 'purge-folder', id: folder.id },
  ];
}
export function removeTag({ items }: VaultSnapshot, id: string): Edit[] {
  return [
    ...[...items.values()]
      .filter(({ content }) => content.tagIds.includes(id))
      .map((item) =>
        patchItem(item, { tagIds: item.content.tagIds.filter((tagId) => tagId !== id) }),
      ),
    { op: 'purge-tag', id },
  ];
}

/** Items that exist twice because two devices changed them. The copy is the offline version. */
export function conflictsOf(items: VaultSnapshot['items']) {
  return [...items.values()]
    .filter(({ content, trashedAt }) => content.conflictOf && !trashedAt)
    .sort(SORTS.name.compare)
    .map((copy) => ({ copy, original: items.get(copy.content.conflictOf ?? '') }));
}
const unmarked = (copy: VaultItem) => without(draftOf(copy), 'conflictOf');
export const keepMine = (copy: VaultItem, original: VaultItem): Edit[] => [
  changeItem(original, unmarked(copy)),
  // Only if the user wants it back, the mark is not needed any more.
  { op: 'trash-item', id: copy.id },
];
export const keepTheirs = (copy: VaultItem): Edit[] => [{ op: 'trash-item', id: copy.id }];
export const keepBoth = (copy: VaultItem): Edit[] => [changeItem(copy, unmarked(copy))];
