/** What importing and restoring share: folders and tags by name, and finding what is there already. */
import { MAX_FOLDER_DEPTH } from '@vaultx/validation';
import {
  type Edit,
  folderPath,
  type ItemDraft,
  type VaultSnapshot,
  without,
} from '@vaultx/vault-client';

type Known = Pick<VaultSnapshot, 'items' | 'folders' | 'tags'>;

/** Gives the id for a name. What does not exist yet is added to `edits`, parents first. */
export function namesToIds({ folders, tags }: Known) {
  const edits: Edit[] = [];
  const key = (names: string[]) => JSON.stringify(names.map((name) => name.toLocaleLowerCase()));
  const folderIds = new Map<string, string>();
  for (const id of folders.keys()) {
    const names = folderPath(folders, id).map(({ content }) => content.name);
    if (!folderIds.has(key(names))) folderIds.set(key(names), id);
  }
  const tagIds = new Map(
    [...tags.values()].map(({ id, content }) => [content.name.toLocaleLowerCase(), id]),
  );
  return {
    edits,
    folder(path: string[]): string | null {
      const names = path.map((name) => name.trim().slice(0, 200)).filter(Boolean);
      let parentId: string | null = null;
      for (const [index, name] of names.slice(0, MAX_FOLDER_DEPTH).entries()) {
        const at = key(names.slice(0, index + 1));
        let id = folderIds.get(at);
        if (!id) {
          id = crypto.randomUUID();
          folderIds.set(at, id);
          edits.push({ op: 'put-folder', id, basedOn: 0, content: { name, parentId } });
        }
        parentId = id;
      }
      return parentId;
    },
    tag(text: string): string {
      const name = text.trim().slice(0, 200);
      const known = tagIds.get(name.toLocaleLowerCase());
      if (known) return known;
      const id = crypto.randomUUID();
      tagIds.set(name.toLocaleLowerCase(), id);
      edits.push({ op: 'put-tag', id, basedOn: 0, content: { name } });
      return id;
    },
  };
}

/** The same for the user: folder, tags, favourite and times do not count. */
export function sameKey(draft: ItemDraft): string {
  const { type, title, notes, customFields } = draft;
  const values = Object.entries(draft.values).sort(([a], [b]) => (a < b ? -1 : 1));
  const fields = customFields.map(({ label, value, hidden }) => [label, value, hidden]);
  return JSON.stringify([type, title.trim(), values, notes, fields]);
}
/** Items outside the trash, by what they contain. */
export const knownItems = ({ items }: Known): Map<string, string> =>
  new Map(
    [...items.values()]
      .filter(({ trashedAt }) => !trashedAt)
      .map(({ id, content }) => [
        sameKey(without(content, 'schemaVersion', 'modifiedAt', 'passwordChangedAt')),
        id,
      ]),
  );
