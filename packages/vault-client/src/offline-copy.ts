/**
 * The encrypted copy of the vault on this device, in IndexedDB. Only for devices where the user
 * turned it on. It holds what the server holds: envelopes, their order, and the session with the
 * WRAPPED vault key. Decrypted content and keys must never get here; every value comes from the
 * server or from `encryptRecord`.
 */
import { type Session, sessionSchema, type VaultRecord } from '@vaultx/validation';
import type { Pending } from './pending.js';

interface SavedVault {
  vaultId: string;
  /** Null after the session ended: then nothing here can be opened, but unsent changes stay. */
  session: Session | null;
  revision: number;
  lastSyncedAt: string | null;
}
/** The highest numbers that this browser has seen. Not secret, and kept after signing out (D5, D10). */
export interface Seen {
  keyVersion: number;
  revision: number;
}

const STORES = ['vaults', 'records', 'pending', 'notes'] as const;
type StoreName = (typeof STORES)[number];
const SIGN_OUT = 'sign-out';

const done = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB'));
  });

let connection: Promise<IDBDatabase> | undefined;
function database(): Promise<IDBDatabase> {
  connection ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('vaultx', 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      db.createObjectStore('vaults', { keyPath: 'vaultId' });
      // The vault id and the record id.
      db.createObjectStore('records');
      db.createObjectStore('pending');
      db.createObjectStore('notes');
    };
    request.onsuccess = () => {
      const db = request.result;
      const drop = () => {
        db.close();
        connection = undefined;
      };
      db.onversionchange = drop;
      db.onclose = drop;
      resolve(db);
    };
    request.onerror = () => reject(request.error ?? new Error('IndexedDB'));
  });
  connection.catch(() => {
    connection = undefined;
  });
  return connection;
}

/** All of `work` or nothing. Resolves when the data is on the disk. */
async function transaction<T>(
  mode: IDBTransactionMode,
  work: (store: (name: StoreName) => IDBObjectStore) => Promise<T>,
): Promise<T> {
  const db = await database();
  const tx = db.transaction([...STORES], mode, { durability: 'strict' });
  const finished = new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB'));
  });
  finished.catch(() => undefined);
  try {
    const result = await work((name) => tx.objectStore(name));
    await finished;
    return result;
  } catch (error) {
    try {
      tx.abort();
    } catch {
      // Already over.
    }
    throw error;
  }
}

/** Every key that starts with this vault. */
const inVault = (vaultId: string) => IDBKeyRange.bound([vaultId], [vaultId, []]);
const savedVault = async (vaults: IDBObjectStore, vaultId: string) =>
  (await done(vaults.get(vaultId))) as SavedVault | undefined;

/** The copy was removed, by the user or in another tab. */
export class CopyGoneError extends Error {}

export class OfflineCopy {
  constructor(readonly vaultId: string) {}

  private write<T>(work: (store: (name: StoreName) => IDBObjectStore, saved: SavedVault) => T) {
    return transaction('readwrite', async (store) => {
      const saved = await savedVault(store('vaults'), this.vaultId);
      if (!saved) throw new CopyGoneError();
      return work(store, saved);
    });
  }

  async state(): Promise<Pick<SavedVault, 'revision' | 'lastSyncedAt'>> {
    const saved = await transaction('readonly', (store) =>
      savedVault(store('vaults'), this.vaultId),
    );
    if (!saved) throw new CopyGoneError();
    return saved;
  }

  records(): Promise<VaultRecord[]> {
    return transaction('readonly', (store) =>
      done(store('records').getAll(inVault(this.vaultId)) as IDBRequest<VaultRecord[]>),
    );
  }

  pending(): Promise<Pending[]> {
    return transaction('readonly', (store) =>
      done(store('pending').getAll(inVault(this.vaultId)) as IDBRequest<Pending[]>),
    );
  }

  /** The records and their revision belong together, so they are written together. */
  async savePull(
    change: { put: VaultRecord[]; remove: string[]; all: boolean },
    revision: number,
    lastSyncedAt: string,
  ): Promise<void> {
    await this.write((store, saved) => {
      const records = store('records');
      if (change.all) records.delete(inVault(this.vaultId));
      for (const id of change.remove) records.delete([this.vaultId, id]);
      for (const record of change.put) records.put(record, [this.vaultId, record.id]);
      store('vaults').put({ ...saved, revision, lastSyncedAt });
    });
  }

  async savePending(put: Pending[], remove: string[]): Promise<void> {
    if (put.length + remove.length === 0) return;
    await this.write((store) => {
      const pending = store('pending');
      for (const id of remove) pending.delete([this.vaultId, id]);
      for (const entry of put) pending.put(entry, [this.vaultId, entry.id]);
    });
  }
}

/** Without IndexedDB, for example in some private windows, there is simply no copy. */
const orNone = <T>(work: Promise<T>): Promise<T | undefined> => work.catch(() => undefined);

export async function openCopy(vaultId: string): Promise<OfflineCopy | undefined> {
  const saved = await orNone(
    transaction('readonly', (store) => savedVault(store('vaults'), vaultId)),
  );
  return saved && new OfflineCopy(vaultId);
}

/** Turned on by the user on this device. */
export async function createCopy(session: Session): Promise<OfflineCopy> {
  const vaultId = session.vault.id;
  await transaction('readwrite', async (store) => {
    if (await savedVault(store('vaults'), vaultId)) return;
    store('vaults').put({ vaultId, session, revision: 0, lastSyncedAt: null } satisfies SavedVault);
  });
  // Otherwise the browser may delete the data when the disk is full, unsent changes included.
  await navigator.storage?.persist?.().catch(() => false);
  return new OfflineCopy(vaultId);
}

/** New settings, or the vault key wrapped for a new password. Does nothing without a copy. */
export async function rememberSession(session: Session): Promise<void> {
  await orNone(
    transaction('readwrite', async (store) => {
      const saved = await savedVault(store('vaults'), session.vault.id);
      if (saved) store('vaults').put({ ...saved, session });
    }),
  );
}

/** For opening the vault without the server. */
export async function savedSession(): Promise<Session | undefined> {
  const vaults = await orNone(
    transaction('readonly', (store) => done(store('vaults').getAll() as IDBRequest<SavedVault[]>)),
  );
  for (const { session } of vaults ?? []) {
    const parsed = sessionSchema.safeParse(session);
    if (parsed.success) return parsed.data;
  }
  return undefined;
}

/**
 * The server ended the session: expired, or this device was revoked. The wrapped key and the records
 * go, so the vault cannot be opened here any more. Unsent changes are ciphertext without a key. They
 * wait for the next sign-in, because a session also just expires and nothing may be lost silently.
 */
export async function closeCopies(): Promise<void> {
  await orNone(
    transaction('readwrite', async (store) => {
      const vaults = (await done(store('vaults').getAll())) as SavedVault[];
      for (const { vaultId } of vaults) {
        store('vaults').put({ vaultId, session: null, revision: 0, lastSyncedAt: null });
      }
      store('records').clear();
    }),
  );
}

export async function deleteCopy(vaultId: string): Promise<void> {
  await transaction('readwrite', async (store) => {
    store('vaults').delete(vaultId);
    store('records').delete(inVault(vaultId));
    store('pending').delete(inVault(vaultId));
  });
}

export const countPending = async (vaultId: string): Promise<number> =>
  (await orNone(
    transaction('readonly', (store) => done(store('pending').count(inVault(vaultId)))),
  )) ?? 0;

export const readSeen = (vaultId: string): Promise<Seen | undefined> =>
  orNone(
    transaction(
      'readonly',
      (store) => done(store('notes').get(vaultId)) as Promise<Seen | undefined>,
    ),
  );
export const writeSeen = (vaultId: string, seen: Seen) =>
  orNone(transaction('readwrite', async (store) => void store('notes').put(seen, vaultId)));

/** Signed out without a connection. The server has to be told later, before anything else. */
export const setSignOutOwed = (owed: boolean) =>
  orNone(
    transaction('readwrite', async (store) => {
      if (owed) store('notes').put(true, SIGN_OUT);
      else store('notes').delete(SIGN_OUT);
    }),
  );
export const isSignOutOwed = async () =>
  (await orNone(transaction('readonly', (store) => done(store('notes').get(SIGN_OUT))))) === true;

/** One tab at a time works with the copy. */
export function withCopyLock<T>(vaultId: string, task: () => Promise<T>): Promise<T> {
  // Missing only outside HTTPS and in tests, where the vault cannot be opened or has one tab.
  if (!navigator.locks) return task();
  return navigator.locks.request(`vaultx-${vaultId}`, task) as Promise<T>;
}
