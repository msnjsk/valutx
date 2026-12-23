/**
 * The decrypted vault. It exists only in the memory of this object, never in browser storage or a
 * query cache, and is dropped when the vault locks. Everything is encrypted here before it is sent.
 */
import { ApiError } from '@vaultx/api-client';
import {
  CryptoError,
  decryptRecord,
  encryptRecord,
  type RecordPurpose,
  type VaultKey,
} from '@vaultx/crypto';
import {
  CONTENT_VERSION,
  type FolderContent,
  folderContentSchema,
  type HistoryContent,
  historyContentSchema,
  type ItemContent,
  itemContentSchema,
  passwordFieldOf,
  MAX_CHANGES,
  MAX_CONTENT_BYTES,
  MAX_REQUEST_BYTES,
  type TagContent,
  tagContentSchema,
  type VaultChange,
  type VaultRecord,
} from '@vaultx/validation';
import { api } from './api';
import { LocalError } from './errors';
import { toBytes, toText } from './keys';

export interface VaultItem {
  id: string;
  revision: number;
  createdAt: string;
  trashedAt: string | null;
  content: ItemContent;
}
export interface VaultFolder {
  id: string;
  revision: number;
  content: FolderContent;
}
export interface VaultTag {
  id: string;
  revision: number;
  content: TagContent;
}
export interface HistoryEntry {
  id: string;
  password: string;
  replacedAt: string;
}

export interface VaultSnapshot {
  status: 'loading' | 'ready' | 'failed';
  items: ReadonlyMap<string, VaultItem>;
  folders: ReadonlyMap<string, VaultFolder>;
  tags: ReadonlyMap<string, VaultTag>;
  /** Records that do not open: damaged, exchanged, or from a newer version. */
  unreadable: ReadonlySet<string>;
  /** Records that the server files differently than their encrypted content says (D9). */
  altered: ReadonlySet<string>;
  /** The server has less than it had before. */
  older: boolean;
  /** The last change was saved, but reading the vault again failed. */
  stale: boolean;
}

type Draft<T> = Omit<T, 'schemaVersion' | 'modifiedAt' | 'passwordChangedAt'>;
export type ItemDraft = Draft<ItemContent>;
interface Target {
  id: string;
  /** The revision that the user saw. Without it, the newest known one. */
  basedOn?: number;
}
export type Edit =
  | (Target & { op: 'put-item'; content: ItemDraft; oldPassword?: string | undefined })
  | (Target & { op: 'put-folder'; content: Draft<FolderContent> })
  | (Target & { op: 'put-tag'; content: Draft<TagContent> })
  | (Target & {
      op: 'trash-item' | 'restore-item' | 'purge-item' | 'purge-folder' | 'purge-tag';
    });

interface Schema<T> {
  safeParse(value: unknown): { success: true; data: T } | { success: false };
}

const EMPTY: VaultSnapshot = {
  status: 'loading',
  items: new Map(),
  folders: new Map(),
  tags: new Map(),
  unreadable: new Set(),
  altered: new Set(),
  older: false,
  stale: false,
};
const sameIds = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && new Set([...a, ...b]).size === a.length;

/** When the password field got its present value. Kept through all other changes of the item. */
function passwordTime(
  old: ItemContent | undefined,
  next: ItemDraft,
  now: string,
): { passwordChangedAt?: string } {
  const field = passwordFieldOf(next.type);
  if (!field || !next.values[field]) return {};
  const same = old?.values[field] === next.values[field];
  return { passwordChangedAt: same ? (old.passwordChangedAt ?? old.modifiedAt) : now };
}

/** Groups that fit into one request each. The order stays. */
function* inRequests(changes: VaultChange[]): Generator<VaultChange[]> {
  let group: VaultChange[] = [];
  let size = 0;
  for (const change of changes) {
    const length = JSON.stringify(change).length + 1;
    const full = group.length === MAX_CHANGES || size + length > MAX_REQUEST_BYTES - 100;
    if (group.length > 0 && full) {
      yield group;
      group = [];
      size = 0;
    }
    group.push(change);
    size += length;
  }
  if (group.length > 0) yield group;
}

export class VaultStore {
  private state = EMPTY;
  private revision = 0;
  private closed = false;
  private queue: Promise<unknown> = Promise.resolve();
  private readonly listeners = new Set<() => void>();

  constructor(
    private readonly key: VaultKey,
    private readonly keyVersion: number,
  ) {}

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  readonly snapshot = () => this.state;

  private publish(change: Partial<VaultSnapshot>): void {
    // An answer that arrives after locking must not bring anything back.
    if (this.closed) return;
    this.state = { ...this.state, ...change };
    for (const listener of this.listeners) listener();
  }

  /** Drops the decrypted data. JavaScript cannot overwrite it; see the threat model. */
  close(): void {
    this.publish(EMPTY);
    this.closed = true;
  }

  /** One after the other, so that an answer never overwrites a newer one. */
  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const result = this.queue.then(task);
    this.queue = result.catch(() => undefined);
    return result;
  }

  load(): Promise<void> {
    return this.enqueue(async () => {
      try {
        await this.sync();
      } catch {
        if (this.state.status === 'ready') this.publish({ stale: true });
        else this.publish({ status: 'failed' });
      }
    });
  }

  private async sync(): Promise<void> {
    const next = {
      items: new Map(this.state.items),
      folders: new Map(this.state.folders),
      tags: new Map(this.state.tags),
      unreadable: new Set(this.state.unreadable),
      altered: new Set(this.state.altered),
    };
    let since = this.revision;
    for (let more = true; more;) {
      const page = await api.vaultChanges(since);
      if (page.revision < since) {
        this.publish({ status: 'ready', older: true, stale: false });
        return;
      }
      if (page.more && page.revision === since) throw new Error('The server repeats itself');
      await Promise.all(page.records.map((record) => this.take(next, record)));
      since = page.revision;
      more = page.more;
    }
    this.revision = since;
    this.publish({ ...next, status: 'ready', older: false, stale: false });
  }

  private async take(
    next: {
      items: Map<string, VaultItem>;
      folders: Map<string, VaultFolder>;
      tags: Map<string, VaultTag>;
      unreadable: Set<string>;
      altered: Set<string>;
    },
    record: VaultRecord,
  ): Promise<void> {
    const { id, revision, ciphertext, createdAt } = record;
    for (const known of Object.values(next)) known.delete(id);
    if (ciphertext === null) return;
    try {
      if (record.kind === 'item') {
        const content = await this.decrypt('vault-item', id, ciphertext, itemContentSchema);
        const { trashedAt, folderId, tagIds } = record;
        next.items.set(id, { id, revision, createdAt, trashedAt, content });
        const same = content.folderId === folderId && sameIds(content.tagIds, tagIds);
        if (!same) next.altered.add(id);
      } else if (record.kind === 'folder') {
        const content = await this.decrypt('folder', id, ciphertext, folderContentSchema);
        next.folders.set(id, { id, revision, content });
        if (content.parentId !== record.parentId) next.altered.add(id);
      } else {
        const content = await this.decrypt('tag', id, ciphertext, tagContentSchema);
        next.tags.set(id, { id, revision, content });
      }
    } catch {
      next.unreadable.add(id);
    }
  }

  private async decrypt<T>(
    purpose: RecordPurpose,
    recordId: string,
    ciphertext: string,
    schema: Schema<T>,
  ): Promise<T> {
    const bytes = await decryptRecord(this.key, { purpose, recordId }, toBytes(ciphertext));
    const result = schema.safeParse(JSON.parse(new TextDecoder('utf-8').decode(bytes)));
    bytes.fill(0);
    if (!result.success) throw new CryptoError('unsupported-envelope');
    return result.data;
  }

  private async encrypt<T>(
    purpose: RecordPurpose,
    recordId: string,
    content: T,
    schema: Schema<T>,
  ): Promise<string> {
    const checked = schema.safeParse(content);
    if (!checked.success) throw new LocalError('not-valid');
    const bytes = new TextEncoder().encode(JSON.stringify(checked.data));
    if (bytes.length > MAX_CONTENT_BYTES) throw new LocalError('too-long');
    const envelope = await encryptRecord(this.key, { purpose, recordId }, bytes);
    bytes.fill(0);
    return toText(envelope);
  }

  /**
   * Encrypts and sends. Each request is applied completely or not at all. If there are too many
   * edits for one request, later ones can fail after earlier ones, so the order must be safe.
   */
  save(edits: Edit[]): Promise<void> {
    return this.enqueue(async () => {
      const changes = await Promise.all(edits.map((edit) => this.toChange(edit, edits)));
      try {
        for (const group of inRequests(changes)) {
          if (this.closed) return;
          await api.changeVault({ keyVersion: this.keyVersion, changes: group });
        }
      } catch (error) {
        // Then the user sees the version that the change collided with.
        if (error instanceof ApiError) await this.sync().catch(() => undefined);
        throw error;
      }
      await this.sync().catch(() => this.publish({ stale: true }));
    });
  }

  private async toChange(edit: Edit, all: Edit[]): Promise<VaultChange> {
    const { items, folders, tags } = this.state;
    const { id } = edit;
    const known = items.get(id) ?? folders.get(id) ?? tags.get(id);
    const target = { id, expectedRevision: edit.basedOn ?? known?.revision ?? 0 };
    const meta = { schemaVersion: CONTENT_VERSION, modifiedAt: new Date().toISOString() } as const;
    // A relation to something that is gone would be refused by the server.
    const exists = (kind: ReadonlyMap<string, unknown>, other: string) =>
      kind.has(other) || all.some((entry) => entry.id === other);

    switch (edit.op) {
      case 'put-item': {
        const folderId =
          edit.content.folderId && exists(folders, edit.content.folderId)
            ? edit.content.folderId
            : null;
        const tagIds = edit.content.tagIds.filter((tagId) => exists(tags, tagId));
        const since = passwordTime(items.get(id)?.content, edit.content, meta.modifiedAt);
        const content = { ...edit.content, ...meta, ...since, folderId, tagIds };
        const ciphertext = await this.encrypt('vault-item', id, content, itemContentSchema);
        const change = { op: 'put-item' as const, ...target, ciphertext, folderId, tagIds };
        if (!edit.oldPassword) return change;
        const history: HistoryContent = {
          schemaVersion: CONTENT_VERSION,
          itemId: id,
          password: edit.oldPassword,
          replacedAt: meta.modifiedAt,
        };
        const entry = crypto.randomUUID();
        const old = await this.encrypt('password-history', entry, history, historyContentSchema);
        return { ...change, history: { id: entry, ciphertext: old } };
      }
      case 'put-folder': {
        const { parentId } = edit.content;
        const content = { ...edit.content, ...meta };
        const ciphertext = await this.encrypt('folder', id, content, folderContentSchema);
        return { op: 'put-folder', ...target, ciphertext, parentId };
      }
      case 'put-tag': {
        const content = { ...edit.content, ...meta };
        const ciphertext = await this.encrypt('tag', id, content, tagContentSchema);
        return { op: 'put-tag', ...target, ciphertext };
      }
      default:
        return { op: edit.op, ...target };
    }
  }

  /** Newest first. Entries that do not open or belong to another item are only counted. */
  async history(itemId: string): Promise<{ entries: HistoryEntry[]; unreadable: number }> {
    const rows = await api.passwordHistory(itemId);
    const entries: HistoryEntry[] = [];
    for (const { id, ciphertext } of rows) {
      try {
        const purpose = 'password-history';
        const content = await this.decrypt(purpose, id, ciphertext, historyContentSchema);
        const { password, replacedAt } = content;
        if (content.itemId === itemId) entries.push({ id, password, replacedAt });
      } catch {
        // Counted below.
      }
    }
    entries.sort((a, b) => b.replacedAt.localeCompare(a.replacedAt));
    return { entries, unreadable: rows.length - entries.length };
  }
}
