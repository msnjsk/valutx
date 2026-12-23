/**
 * The decrypted vault. It exists only in the memory of this object, never in browser storage or a
 * query cache, and is dropped when the vault locks. Everything is encrypted here before it is sent.
 *
 * With an offline copy, each change first waits on this device, encrypted, and is then sent. The view
 * is what the server has with the waiting changes on top. Without a copy, changes go straight out.
 */
import { type ApiClient, ApiError } from '@vaultx/api-client';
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
  MAX_FOLDER_DEPTH,
  MAX_OLDER_HISTORY,
  MAX_REQUEST_BYTES,
  type TagContent,
  tagContentSchema,
  type VaultChange,
  type VaultRecord,
} from '@vaultx/validation';
import { LocalError } from './errors.js';
import { toBytes, toText } from './keys.js';
import {
  CopyGoneError,
  type OfflineCopy,
  type Seen,
  withCopyLock,
  writeSeen,
} from './offline-copy.js';
import {
  addChange,
  markAccepted,
  markSent,
  meet,
  nextChange,
  type Pending,
  type Put,
} from './pending.js';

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
  /** The server did not answer the last time. This may not be the latest state. */
  stale: boolean;
  /** When this device last had the complete state of the server. */
  lastSyncedAt: string | null;
  /** This device keeps an encrypted copy. */
  offline: boolean;
  /** Records with changes that the server does not have yet. */
  pending: ReadonlySet<string>;
  /** Why the server refuses the waiting changes. */
  refused: string | null;
  /** What the rules for conflicts decided since the vault was opened. */
  notes: readonly SyncNote[];
}
/** Names are decrypted content, so notes stay in memory like everything else. */
export interface SyncNote {
  kind:
    'copy' | 'copy-of-deleted' | 'edit-won' | 'name-lost' | 'folder-kept' | 'tag-kept' | 'moved-up';
  name: string;
}
type Contents = Pick<VaultSnapshot, 'unreadable' | 'altered'> & {
  items: Map<string, VaultItem>;
  folders: Map<string, VaultFolder>;
  tags: Map<string, VaultTag>;
  unreadable: Set<string>;
  altered: Set<string>;
};
type Content = ItemContent | FolderContent | TagContent;

type Draft<T> = Omit<T, 'schemaVersion' | 'modifiedAt' | 'passwordChangedAt'>;
export type ItemDraft = Draft<ItemContent>;
interface Target {
  id: string;
  /** The revision that the user saw. Without it, the newest known one. */
  basedOn?: number;
}
export type Edit =
  | (Target & {
      op: 'put-item';
      content: ItemDraft;
      oldPassword?: string | undefined;
      /** From a backup. */
      history?: Omit<HistoryEntry, 'id'>[];
      passwordChangedAt?: string | undefined;
    })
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
  lastSyncedAt: null,
  offline: false,
  pending: new Set(),
  refused: null,
  notes: [],
};
const emptyContents = (): Contents => ({
  items: new Map(),
  folders: new Map(),
  tags: new Map(),
  unreadable: new Set(),
  altered: new Set(),
});
const PURPOSE = { item: 'vault-item', folder: 'folder', tag: 'tag' } as const;
/** Rounds of reading and sending. Each settles something, unless other devices keep changing it. */
const MAX_ROUNDS = 40;
const isNew = <T>(value: T | undefined): value is T => value !== undefined;
/** The server said no. Anything else, like a gateway without its server, may pass with time. */
const isRefusal = (error: unknown): error is ApiError =>
  error instanceof ApiError &&
  error.status >= 400 &&
  error.status < 500 &&
  error.status !== 429 &&
  error.code !== 'not_signed_in';
/** Equal for the user, whatever the times say. */
const sameContent = (a: Content, b: Content) => {
  const text = (content: Content) =>
    JSON.stringify(content, (key, value: unknown) =>
      ['modifiedAt', 'passwordChangedAt', 'conflictOf'].includes(key)
        ? undefined
        : value && typeof value === 'object' && !Array.isArray(value)
          ? Object.fromEntries(Object.entries(value).sort(([x], [y]) => (x < y ? -1 : 1)))
          : value,
    );
  return text(a) === text(b);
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

/** What the store needs from the server. */
export type VaultApi = Pick<
  ApiClient,
  'vaultChanges' | 'changeVault' | 'passwordHistory' | 'allPasswordHistory'
>;

export class VaultStore {
  private state = EMPTY;
  private revision = 0;
  private closed = false;
  private queue: Promise<unknown> = Promise.resolve();
  private readonly listeners = new Set<() => void>();
  /** The server's records, decrypted. Without waiting changes this is also the view. */
  private server: Contents = emptyContents();
  /** The same records as they came. Kept only for a device with a copy. */
  private known = new Map<string, VaultRecord>();
  private pending = new Map<string, Pending>();
  /** Decrypted content of waiting changes, by the envelope that it came from. */
  private readonly drafts = new Map<string, Content>();
  private isOpen = false;
  private seenRevision: number;

  constructor(
    private readonly api: VaultApi,
    private readonly key: VaultKey,
    private readonly keyVersion: number,
    private copy?: OfflineCopy | undefined,
    seen?: Seen | undefined,
    private readonly vaultId?: string | undefined,
  ) {
    this.seenRevision = seen?.revision ?? 0;
    this.state = { ...EMPTY, offline: Boolean(copy) };
  }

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
    this.server = emptyContents();
    this.known.clear();
    this.pending.clear();
    this.drafts.clear();
  }

  /** One after the other, so that an answer never overwrites a newer one. Also between tabs. */
  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const { copy } = this;
    const guarded = () => (copy ? withCopyLock(copy.vaultId, task) : task());
    const result = this.queue.then(guarded);
    this.queue = result.catch(() => undefined);
    return result;
  }

  load(): Promise<void> {
    return this.enqueue(async () => {
      try {
        if (this.copy) {
          await this.readCopy(this.copy);
          await this.exchange(this.copy);
        } else {
          await this.pull();
        }
      } catch (error) {
        if (error instanceof CopyGoneError) this.forgetCopy();
        if (this.state.status !== 'ready') this.publish({ status: 'failed' });
        else if (isRefusal(error)) this.publish({ refused: error.code });
        else this.publish({ stale: true });
      }
    });
  }

  /** The user accepts that the server has an older state, for example a restored backup. */
  acceptOlder(): Promise<void> {
    void this.enqueue(async () => {
      this.revision = 0;
      this.seenRevision = 0;
      this.server = emptyContents();
      this.known.clear();
      await this.copy?.savePull({ put: [], remove: [], all: true }, 0, new Date(0).toISOString());
    }).catch(() => undefined);
    return this.load();
  }

  /** From now on with a copy on this device, or without. */
  async useCopy(copy: OfflineCopy | undefined): Promise<void> {
    await this.enqueue(async () => {
      this.copy = copy;
      this.isOpen = false;
      this.revision = 0;
      this.server = emptyContents();
      this.known.clear();
      this.pending.clear();
      const offline = Boolean(copy);
      this.publish({ offline, pending: new Set(), refused: null, lastSyncedAt: null });
    });
    await this.load();
  }

  private forgetCopy(): void {
    this.copy = undefined;
    this.pending.clear();
    this.publish({ offline: false, pending: new Set(), refused: null });
  }

  /** The server's changes since the last time. */
  private async pull(): Promise<void> {
    const next = {
      items: new Map(this.server.items),
      folders: new Map(this.server.folders),
      tags: new Map(this.server.tags),
      unreadable: new Set(this.server.unreadable),
      altered: new Set(this.server.altered),
    };
    const changed: VaultRecord[] = [];
    let since = this.revision;
    for (let more = true; more;) {
      const page = await this.api.vaultChanges(since);
      if (page.revision < since) {
        this.publish({ status: 'ready', older: true, stale: false });
        return;
      }
      if (page.more && page.revision === since) throw new Error('The server repeats itself');
      await Promise.all(page.records.map((record) => this.take(next, record)));
      if (this.copy) changed.push(...page.records);
      since = page.revision;
      more = page.more;
    }
    if (this.closed) return;
    const lastSyncedAt = new Date().toISOString();
    if (this.copy) {
      // A deleted record leaves a trace only while a change of it waits.
      const isGone = ({ id, ciphertext }: VaultRecord) => !ciphertext && !this.pending.has(id);
      const put = changed.filter((record) => !isGone(record));
      const remove = changed.filter(isGone).map(({ id }) => id);
      await this.copy.savePull({ put, remove, all: false }, since, lastSyncedAt);
      for (const record of put) this.known.set(record.id, record);
      for (const id of remove) this.known.delete(id);
    }
    this.revision = since;
    this.server = next;
    const older = since < this.seenRevision;
    if (!older && since > this.seenRevision) {
      this.seenRevision = since;
      const { keyVersion, vaultId } = this;
      if (vaultId) await writeSeen(vaultId, { keyVersion, revision: since });
    }
    this.show({ status: 'ready', older, stale: false, lastSyncedAt });
  }

  /** Puts the waiting changes on top of what the server has. */
  private show(change: Partial<VaultSnapshot> = {}): void {
    const { server, pending } = this;
    if (pending.size === 0) {
      this.publish({ ...server, pending: new Set(), ...change });
      return;
    }
    const view = {
      items: new Map(server.items),
      folders: new Map(server.folders),
      tags: new Map(server.tags),
      unreadable: new Set(server.unreadable),
      altered: new Set(server.altered),
    };
    for (const entry of pending.values()) {
      const { id, base: revision, put, purge, trashed } = entry;
      const content = put && this.drafts.get(put.ciphertext);
      if (purge || put) for (const list of Object.values(view)) list.delete(id);
      if (purge) continue;
      if (put && !content) {
        view.unreadable.add(id);
      } else if (entry.kind === 'folder' && content) {
        view.folders.set(id, { id, revision, content: content as FolderContent });
      } else if (entry.kind === 'tag' && content) {
        view.tags.set(id, { id, revision, content: content as TagContent });
      } else if (entry.kind === 'item') {
        const old = server.items.get(id);
        const next = (content as ItemContent | undefined) ?? old?.content;
        if (!next) continue;
        const createdAt = old?.createdAt ?? entry.createdAt;
        const before = old?.trashedAt ?? null;
        const trashedAt =
          trashed === undefined ? before : trashed ? (before ?? next.modifiedAt) : null;
        view.items.set(id, { id, revision, createdAt, trashedAt, content: next });
      }
    }
    this.publish({ ...view, pending: new Set(pending.keys()), ...change });
  }

  /** What this device has. Read again if another tab changed it. */
  private async readCopy(copy: OfflineCopy): Promise<void> {
    const { revision, lastSyncedAt } = await copy.state();
    if (!this.isOpen || revision !== this.revision) {
      const next = emptyContents();
      const records = await copy.records();
      await Promise.all(records.map((record) => this.take(next, record)));
      this.known = new Map(records.map((record) => [record.id, record]));
      this.server = next;
      this.revision = revision;
      this.seenRevision = Math.max(this.seenRevision, revision);
    }
    this.pending = new Map((await copy.pending()).map((entry) => [entry.id, entry]));
    for (const entry of this.pending.values()) await this.readDraft(entry);
    this.isOpen = true;
    // An empty copy says nothing about the vault, so the page waits for the server.
    if (lastSyncedAt || this.pending.size > 0) this.show({ status: 'ready', lastSyncedAt });
  }

  private async readDraft({ id, kind, put }: Pending): Promise<Content | undefined> {
    if (!put) return undefined;
    const known = this.drafts.get(put.ciphertext);
    if (known) return known;
    const schema: Schema<Content> =
      kind === 'item'
        ? itemContentSchema
        : kind === 'folder'
          ? folderContentSchema
          : tagContentSchema;
    try {
      const content = await this.decrypt(PURPOSE[kind], id, put.ciphertext, schema);
      this.drafts.set(put.ciphertext, content);
      return content;
    } catch {
      return undefined;
    }
  }

  /** On the disk first, then in this object. */
  private async change(copy: OfflineCopy, put: Pending[], remove: string[] = []): Promise<void> {
    await copy.savePending(put, remove);
    for (const id of remove) this.pending.delete(id);
    for (const entry of put) this.pending.set(entry.id, entry);
  }

  private async saveToCopy(copy: OfflineCopy, edits: Edit[]): Promise<void> {
    const waiting = new Map(this.pending);
    await this.readCopy(copy);
    const { items, folders, tags } = this.state;
    for (const { id, basedOn } of edits) {
      const view = items.get(id) ?? folders.get(id) ?? tags.get(id);
      const isOther = JSON.stringify(waiting.get(id)) !== JSON.stringify(this.pending.get(id));
      // Changed since the user opened it, by the server or in another tab.
      if (isOther || (basedOn !== undefined && basedOn !== (view?.revision ?? 0))) {
        throw new ApiError(409, 'outdated', 'Changed in the meantime');
      }
    }
    const changes = await Promise.all(edits.map((edit) => this.toChange(edit, edits)));
    const before = new Map(this.pending);
    const next = new Map(this.pending);
    const now = new Date().toISOString();
    for (const change of changes) {
      const { id } = change;
      const entry = addChange(next.get(id), change, this.known.get(id), now);
      if (entry) next.set(id, entry);
      else next.delete(id);
    }
    const ids = [...new Set(changes.map(({ id }) => id))];
    await this.change(
      copy,
      ids.map((id) => next.get(id)).filter(isNew),
      ids.filter((id) => !next.has(id)),
    );
    for (const id of ids) {
      const entry = next.get(id);
      if (entry) await this.readDraft(entry);
    }
    this.show();
    // Known to be offline: the next attempt comes by itself, and nobody waits for it.
    if (this.state.stale || !navigator.onLine) return;
    try {
      await this.exchange(copy);
    } catch (error) {
      if (error instanceof CopyGoneError) throw error;
      if (!isRefusal(error)) {
        this.publish({ stale: true });
        return;
      }
      if (before.size > 0) {
        this.publish({ refused: error.code });
        return;
      }
      // Only this change can be the reason. It is taken back, and the user sees why.
      const refused = ids.filter((id) => this.pending.has(id) && !this.pending.get(id)?.accepted);
      await this.change(copy, [], refused);
      this.show();
      throw error;
    }
  }

  /** Gives up everything that the server does not have yet. */
  discardPending(): Promise<void> {
    void this.enqueue(async () => {
      if (!this.copy) return;
      await this.change(this.copy, [], [...this.pending.keys()]);
      this.show({ refused: null });
    }).catch(() => undefined);
    return this.load();
  }

  /** Reads, settles conflicts and sends, until nothing waits. */
  private async exchange(copy: OfflineCopy): Promise<void> {
    let refusal: ApiError | undefined;
    for (let round = 0; round < MAX_ROUNDS; round += 1) {
      await this.pull();
      // A server with an older state must be looked at by the user first.
      if (this.closed || this.state.older) return;
      if (this.pending.size === 0) {
        this.publish({ refused: null });
        return;
      }
      await this.settle(copy);
      const changes = await this.nextRequests(copy);
      this.show();
      if (changes.length === 0) continue;
      refusal = await this.send(copy, changes);
      // "Outdated" is answered by reading again. Everything else would be refused again.
      if (refusal && refusal.code !== 'outdated') throw refusal;
    }
    throw refusal ?? new ApiError(409, 'outdated', 'No end');
  }

  private async send(copy: OfflineCopy, changes: VaultChange[]): Promise<ApiError | undefined> {
    const entries = (
      group: VaultChange[],
      mark: (entry: Pending, change: VaultChange) => Pending,
    ) =>
      group.flatMap((change) => {
        const entry = this.pending.get(change.id);
        return entry ? [mark(entry, change)] : [];
      });
    for (const group of inRequests(changes)) {
      if (this.closed) return undefined;
      await this.change(copy, entries(group, markSent));
      try {
        await this.api.changeVault({ keyVersion: this.keyVersion, changes: group });
      } catch (error) {
        if (isRefusal(error)) return error;
        throw error;
      }
      if (this.closed) return undefined;
      await this.change(copy, entries(group, markAccepted));
    }
    return undefined;
  }

  private note(kind: SyncNote['kind'], name: string): void {
    this.publish({ notes: [...this.state.notes, { kind, name }] });
  }
  private nameOf(id: string): string {
    const { items, folders, tags } = this.server;
    return (
      items.get(id)?.content.title ??
      folders.get(id)?.content.name ??
      tags.get(id)?.content.name ??
      ''
    );
  }

  /** Applies the rules for conflicts to every waiting change. */
  private async settle(copy: OfflineCopy): Promise<void> {
    for (const entry of [...this.pending.values()]) {
      const { id, kind } = entry;
      const record = this.known.get(id);
      const meeting = meet(entry, record);
      if (meeting.result === 'keep') {
        const isIdle = nextChange(meeting.entry, record) === null;
        if (isIdle) await this.change(copy, [], [id]);
        else if (meeting.entry !== entry) await this.change(copy, [meeting.entry]);
        continue;
      }
      if (meeting.result === 'drop') {
        if (meeting.lost) this.note('edit-won', this.nameOf(id));
        await this.change(copy, [], [id]);
        continue;
      }
      const mine = await this.readDraft(entry);
      const { items, folders, tags } = this.server;
      const theirs = (items.get(id) ?? folders.get(id) ?? tags.get(id))?.content;
      // Damaged on this device: nothing can be saved from it.
      if (!mine || (theirs && sameContent(mine, theirs))) {
        await this.change(copy, [], [id]);
      } else if (kind === 'item') {
        await this.change(copy, [await this.asCopy(entry, mine as ItemContent)], [id]);
        this.note(theirs ? 'copy' : 'copy-of-deleted', (mine as ItemContent).title);
      } else if (theirs) {
        await this.change(copy, [], [id]);
        this.note('name-lost', (mine as FolderContent).name);
      } else {
        // Deleted there and renamed here. It holds nothing any more.
        await this.change(copy, [], [id]);
        this.note('edit-won', (mine as FolderContent).name);
      }
    }
  }

  /** The user's version as an item of its own. The id is part of the encryption, so all is new. */
  private async asCopy(entry: Pending, content: ItemContent): Promise<Pending> {
    const id = crypto.randomUUID();
    const marked: ItemContent = { ...content, conflictOf: entry.id };
    const ciphertext = await this.encrypt('vault-item', id, marked, itemContentSchema);
    this.drafts.set(ciphertext, marked);
    const history: Pending['history'] = [];
    for (const old of entry.history) {
      try {
        const purpose = 'password-history';
        const read = await this.decrypt(purpose, old.id, old.ciphertext, historyContentSchema);
        const next = { ...read, itemId: id };
        const nextId = crypto.randomUUID();
        const envelope = await this.encrypt(purpose, nextId, next, historyContentSchema);
        history.push({ id: nextId, ciphertext: envelope });
      } catch {
        // Damaged. The item itself matters more.
      }
    }
    return {
      id,
      kind: 'item',
      base: 0,
      baseMark: null,
      baseTrashed: false,
      createdAt: entry.createdAt,
      put: { ciphertext, folderId: marked.folderId, tagIds: marked.tagIds, parentId: null },
      history,
      sent: [],
      ...(entry.trashed ? { trashed: true } : {}),
    };
  }

  /** One change for each record, in an order in which every part of it is safe. */
  private async nextRequests(copy: OfflineCopy): Promise<VaultChange[]> {
    await this.repairRelations(copy);
    const order: VaultChange['op'][] = ['purge-item', 'put-folder', 'put-tag', 'put-item'];
    const rank = ({ op }: VaultChange) =>
      op.startsWith('purge-') && op !== 'purge-item'
        ? order.length + 1
        : (order.indexOf(op) + 5) % 5;
    const changes: VaultChange[] = [];
    for (const entry of [...this.pending.values()]) {
      const { id, kind, purge } = entry;
      if (purge && kind !== 'item') {
        const inside = this.uses(id);
        const isLeaving = (user: string) => {
          const other = this.pending.get(user);
          return Boolean(other?.put || other?.purge);
        };
        if (!inside.every(isLeaving)) {
          // Another device put something in. It stays, because deleting it would lose the place.
          this.note(kind === 'folder' ? 'folder-kept' : 'tag-kept', this.nameOf(id));
          await this.change(copy, [], [id]);
          continue;
        }
        // Items on their way out for good need two steps, so the folder waits for them.
        if (inside.some((user) => !this.pending.get(user)?.put)) continue;
      }
      const change = nextChange(entry, this.known.get(id));
      if (change) changes.push(change);
    }
    const depth = (change: VaultChange) =>
      change.op === 'put-folder' ? this.depthOf(change.id) : 0;
    return changes.sort((a, b) => rank(a) - rank(b) || depth(a) - depth(b));
  }

  /** Records of the server that name this folder or tag. */
  private uses(id: string): string[] {
    return [...this.known.values()]
      .filter((record) => {
        if (record.ciphertext === null) return false;
        if (record.kind === 'item') return record.folderId === id || record.tagIds.includes(id);
        return record.kind === 'folder' && record.parentId === id;
      })
      .map((record) => record.id);
  }

  private exists(id: string): boolean {
    const entry = this.pending.get(id);
    return entry?.purge ? false : Boolean(entry?.put ?? this.known.get(id)?.ciphertext);
  }
  private parentOf(id: string): string | null {
    const put = this.pending.get(id)?.put;
    if (put) return put.parentId;
    const record = this.known.get(id);
    return record?.kind === 'folder' ? record.parentId : null;
  }
  /** From the top. Infinity for a loop. */
  private depthOf(id: string): number {
    let depth = 1;
    for (let at = this.parentOf(id); at; at = this.parentOf(at)) {
      depth += 1;
      if (depth > 1000) return Infinity;
    }
    return depth;
  }

  /** Folders and tags may be gone, and folders moved, since the change was made. */
  private async repairRelations(copy: OfflineCopy): Promise<void> {
    for (const entry of [...this.pending.values()]) {
      const { put, kind } = entry;
      if (!put || kind === 'tag') continue;
      const content = await this.readDraft(entry);
      if (!content) continue;
      if (kind === 'folder') {
        const { parentId } = put;
        if (!parentId) continue;
        if (this.exists(parentId) && this.depthOf(entry.id) <= MAX_FOLDER_DEPTH) continue;
        const fixed = { ...(content as FolderContent), parentId: null };
        await this.replace(copy, entry, { ...put, parentId: null }, fixed);
        this.note('moved-up', fixed.name);
      } else {
        const folderId = put.folderId && this.exists(put.folderId) ? put.folderId : null;
        const tagIds = put.tagIds.filter((tagId) => this.exists(tagId));
        if (folderId === put.folderId && tagIds.length === put.tagIds.length) continue;
        const fixed = { ...(content as ItemContent), folderId, tagIds };
        await this.replace(copy, entry, { ...put, folderId, tagIds }, fixed);
      }
    }
  }
  private async replace(copy: OfflineCopy, entry: Pending, put: Put, content: Content) {
    const { id, kind } = entry;
    const schema: Schema<Content> = kind === 'item' ? itemContentSchema : folderContentSchema;
    const ciphertext = await this.encrypt(PURPOSE[kind], id, content, schema);
    this.drafts.set(ciphertext, content);
    await this.change(copy, [{ ...entry, put: { ...put, ciphertext } }]);
  }

  private async take(next: Contents, record: VaultRecord): Promise<void> {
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
      if (this.copy) return this.saveToCopy(this.copy, edits);
      const changes = await Promise.all(edits.map((edit) => this.toChange(edit, edits)));
      try {
        for (const group of inRequests(changes)) {
          if (this.closed) return;
          await this.api.changeVault({ keyVersion: this.keyVersion, changes: group });
        }
      } catch (error) {
        // Then the user sees the version that the change collided with.
        if (error instanceof ApiError) await this.pull().catch(() => undefined);
        throw error;
      }
      await this.pull().catch(() => this.publish({ stale: true }));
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
        const since = edit.passwordChangedAt
          ? { passwordChangedAt: edit.passwordChangedAt }
          : passwordTime(items.get(id)?.content, edit.content, meta.modifiedAt);
        const content = { ...edit.content, ...meta, ...since, folderId, tagIds };
        const ciphertext = await this.encrypt('vault-item', id, content, itemContentSchema);
        const change = { op: 'put-item' as const, ...target, ciphertext, folderId, tagIds };
        const old = async (password: string, replacedAt: string) => {
          const history: HistoryContent = {
            schemaVersion: CONTENT_VERSION,
            itemId: id,
            password,
            replacedAt,
          };
          const entry = crypto.randomUUID();
          const purpose = 'password-history';
          const envelope = await this.encrypt(purpose, entry, history, historyContentSchema);
          return { id: entry, ciphertext: envelope };
        };
        const older = (edit.history ?? [])
          .toSorted((a, b) => a.replacedAt.localeCompare(b.replacedAt))
          .slice(-MAX_OLDER_HISTORY);
        return {
          ...change,
          ...(edit.oldPassword ? { history: await old(edit.oldPassword, meta.modifiedAt) } : {}),
          ...(older.length > 0
            ? {
                olderHistory: await Promise.all(
                  older.map((entry) => old(entry.password, entry.replacedAt)),
                ),
              }
            : {}),
        };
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

  /** Of every item, for a backup. Needs the server. */
  async allHistory(): Promise<Map<string, HistoryEntry[]>> {
    const rows: { id: string; itemId: string; ciphertext: string }[] = [];
    for (let after: string | undefined, more = true; more; after = rows.at(-1)?.id) {
      const page = await this.api.allPasswordHistory(after);
      rows.push(...page.entries);
      more = page.more && page.entries.length > 0;
    }
    const found = new Map<string, HistoryEntry[]>();
    for (const { id, itemId, ciphertext } of rows) {
      try {
        const purpose = 'password-history';
        const content = await this.decrypt(purpose, id, ciphertext, historyContentSchema);
        if (content.itemId !== itemId) continue;
        const { password, replacedAt } = content;
        found.set(itemId, [...(found.get(itemId) ?? []), { id, password, replacedAt }]);
      } catch {
        // Damaged. It could not be shown in the app either.
      }
    }
    return found;
  }

  /** Newest first. Entries that do not open or belong to another item are only counted. */
  async history(itemId: string): Promise<{ entries: HistoryEntry[]; unreadable: number }> {
    const waiting = this.pending.get(itemId);
    const isAtServer = !waiting || waiting.base > 0;
    const rows = [
      ...(isAtServer ? await this.api.passwordHistory(itemId) : []),
      ...(waiting?.history ?? []),
    ];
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
