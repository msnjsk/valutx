/**
 * Changes that wait to be sent, one entry for each record, and the rules for the case that the server
 * has a newer version (SYSTEM_ARCHITECTURE.md, section 5.3). The result depends only on the order at
 * the server, never on a clock. Pure functions: no storage, no keys, no decrypted data.
 */
import { MAX_OLDER_HISTORY, type VaultChange, type VaultRecord } from '@vaultx/validation';

/** A copy without these properties. */
export function without<T extends object, K extends keyof T>(value: T, ...keys: K[]): Omit<T, K> {
  const rest = Object.entries(value).filter(([key]) => !(keys as string[]).includes(key));
  return Object.fromEntries(rest) as Omit<T, K>;
}

export interface Put {
  ciphertext: string;
  /** What the server needs besides. Each kind uses its own. */
  folderId: string | null;
  tagIds: string[];
  parentId: string | null;
}
interface OldPassword {
  id: string;
  ciphertext: string;
}
export interface Pending {
  id: string;
  kind: VaultRecord['kind'];
  /** The version at the server that this change starts from. 0 for a new record. */
  base: number;
  baseMark: string | null;
  baseTrashed: boolean;
  /** For new records, until the server names its own time. */
  createdAt: string;
  put?: Put;
  /** Replaced passwords, oldest first. */
  history: OldPassword[];
  trashed?: boolean;
  purge?: true;
  /** Versions that were sent without knowing the answer. They are our own if they turn up. */
  sent: { mark: string; history: string | null }[];
  /** The server took this step. What it has now contains our change. */
  accepted?: 'put' | 'trash';
}

/**
 * Recognises an envelope by its end, the authentication tag. Every encryption has its own key and
 * nonce, so two different envelopes do not share it.
 */
export const markOf = (ciphertext: string) => ciphertext.slice(-22);
const isTrashed = (record: VaultRecord | undefined) =>
  record?.kind === 'item' && record.trashedAt !== null;
const KINDS = { 'put-item': 'item', 'put-folder': 'folder', 'put-tag': 'tag' } as const;
const PURGED = { 'purge-item': 'item', 'purge-folder': 'folder', 'purge-tag': 'tag' } as const;

/** Adds one more change of the user. Undefined if nothing is left to send. */
export function addChange(
  before: Pending | undefined,
  change: VaultChange,
  record: VaultRecord | undefined,
  now: string,
): Pending | undefined {
  const { op, id } = change;
  const start = (kind: Pending['kind']): Pending => ({
    id,
    kind,
    base: record?.revision ?? 0,
    baseMark: record?.ciphertext ? markOf(record.ciphertext) : null,
    baseTrashed: isTrashed(record),
    createdAt: now,
    history: [],
    sent: [],
  });
  // What the user does now comes after whatever the server took.
  const known = (kind: Pending['kind']) => without(before ?? start(kind), 'accepted');
  switch (op) {
    case 'put-item':
    case 'put-folder':
    case 'put-tag': {
      const entry = known(KINDS[op]);
      const put: Put = {
        ciphertext: change.ciphertext,
        folderId: op === 'put-item' ? change.folderId : null,
        tagIds: op === 'put-item' ? change.tagIds : [],
        parentId: op === 'put-folder' ? change.parentId : null,
      };
      const old = op === 'put-item' ? [change.olderHistory ?? [], change.history ?? []].flat() : [];
      return { ...entry, put, history: [...entry.history, ...old] };
    }
    case 'trash-item':
      return { ...known('item'), trashed: true };
    case 'restore-item':
      return { ...known('item'), trashed: false };
    default: {
      const entry = without(known(PURGED[op]), 'put', 'trashed');
      // The server never heard of it.
      if (entry.base === 0 && entry.sent.length === 0) return undefined;
      return { ...entry, history: [], purge: true };
    }
  }
}

export type Meeting =
  | { result: 'keep'; entry: Pending }
  /** Done, or without effect any more. `lost` if the other side won, so that the user is told. */
  | { result: 'drop'; lost: boolean }
  /** Changed on both sides, or deleted for good on the other. The content needs a second place. */
  | { result: 'conflict' };

const drop = (lost: boolean): Meeting => ({ result: 'drop', lost });

/** Compares a waiting change with what the server has now. */
export function meet(entry: Pending, record: VaultRecord | undefined): Meeting {
  const { put, purge, trashed, sent, accepted } = entry;
  if (!record?.ciphertext) {
    // No trace at the server: new, and it did not arrive yet.
    if (entry.base === 0 && !record) return purge ? drop(false) : { result: 'keep', entry };
    if (purge || accepted === 'put') return drop(false);
    return put ? { result: 'conflict' } : drop(true);
  }
  const mark = markOf(record.ciphertext);
  if (record.revision === entry.base) return { result: 'keep', entry };

  const next: Pending = {
    ...without(entry, 'accepted'),
    base: record.revision,
    baseMark: mark,
    baseTrashed: isTrashed(record),
    sent: [],
  };
  const own = accepted === 'put' ? sent.at(-1) : sent.find((version) => version.mark === mark);
  if (own) {
    // They are sent in order, so everything before the last one that was sent is there too.
    next.history = entry.history.slice(entry.history.findIndex(({ id }) => id === own.history) + 1);
    if (put && markOf(put.ciphertext) === own.mark) delete next.put;
    return left(next, record);
  }
  const sameContent = mark === entry.baseMark;
  if (put) {
    if (!sameContent) return { result: 'conflict' };
    // Moved to the trash there, edited here: the edit wins.
    if (entry.kind === 'item') next.trashed = trashed ?? false;
    return { result: 'keep', entry: next };
  }
  if (purge) {
    // Restored or edited there.
    const wanted = !sameContent || (entry.baseTrashed && !isTrashed(record));
    return wanted ? drop(true) : { result: 'keep', entry: next };
  }
  if (accepted === 'trash') return drop(false);
  if (trashed && !sameContent) return drop(true);
  return left(next, record);
}

function left(entry: Pending, record: VaultRecord): Meeting {
  const idle =
    !entry.put &&
    !entry.purge &&
    entry.history.length === 0 &&
    (entry.trashed === undefined || entry.trashed === isTrashed(record));
  return idle ? drop(false) : { result: 'keep', entry };
}

/** The next request for one record. Null if the server already has everything. */
export function nextChange(entry: Pending, record: VaultRecord | undefined): VaultChange | null {
  const { id, kind, put, purge, trashed } = entry;
  const target = { id, expectedRevision: entry.base };
  if (purge) {
    if (kind === 'folder') return { op: 'purge-folder', ...target };
    if (kind === 'tag') return { op: 'purge-tag', ...target };
    return { op: isTrashed(record) ? 'purge-item' : 'trash-item', ...target };
  }
  if (put && kind === 'folder') {
    return { op: 'put-folder', ...target, ciphertext: put.ciphertext, parentId: put.parentId };
  }
  if (put && kind === 'tag') return { op: 'put-tag', ...target, ciphertext: put.ciphertext };

  const old = entry.history.slice(0, MAX_OLDER_HISTORY + 1);
  const history = old.pop();
  // An old password that is left over goes along with the content that the server has.
  const content = put ?? (history && record?.kind === 'item' ? record : undefined);
  if (content?.ciphertext) {
    const { ciphertext, folderId, tagIds } = content;
    return {
      op: 'put-item',
      ...target,
      ciphertext,
      folderId,
      tagIds,
      ...(history ? { history } : {}),
      ...(old.length > 0 ? { olderHistory: old } : {}),
    };
  }
  if (trashed === undefined || trashed === isTrashed(record)) return null;
  return { op: trashed ? 'trash-item' : 'restore-item', ...target };
}

/** Before sending, so that a version is recognised even if the answer gets lost. */
export function markSent(entry: Pending, change: VaultChange): Pending {
  if (!('ciphertext' in change)) return entry;
  const history = change.op === 'put-item' ? (change.history?.id ?? null) : null;
  const mark = markOf(change.ciphertext);
  // The latest last, and each only once, however often it is tried.
  const others = entry.sent.filter((version) => version.mark !== mark);
  return { ...entry, sent: [...others, { mark, history }] };
}
export const markAccepted = (entry: Pending, change: VaultChange): Pending => ({
  ...entry,
  accepted: 'ciphertext' in change ? 'put' : 'trash',
});
