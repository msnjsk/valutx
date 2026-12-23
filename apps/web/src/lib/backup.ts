/**
 * Encrypted backup files. docs/security/SHARING_FILES_BACKUP.md, section 3.
 *
 * Layout: "VAULTXBK", format version 1, number of the profile, salt (16), backup id (16), wrapped file
 * key (126), then the encrypted content: length of the list (4), the list as JSON, the files.
 */
import {
  type Argon2idParams,
  createBackupFileKey,
  createKdfSalt,
  CryptoError,
  decryptFile,
  encryptFile,
  type FileKey,
  KDF_PROFILES,
  openBackupFileKey,
} from '@vaultx/crypto';
import {
  type BackupContent,
  backupContentSchema,
  CONTENT_VERSION,
  passwordFieldOf,
} from '@vaultx/validation';
import {
  backupPasswordKey,
  type Edit,
  folderPath,
  type HistoryEntry,
  LocalError,
  type VaultSnapshot,
  without,
} from '@vaultx/vault-client';
import { knownItems, namesToIds, sameKey } from './add-items';

type Bytes = Uint8Array<ArrayBuffer>;
const MAGIC = new TextEncoder().encode('VAULTXBK');
const FORMAT = 1;
/** Only these can be named by a file. */
const PROFILES: Record<number, Argon2idParams> = {
  1: KDF_PROFILES.standard,
  2: KDF_PROFILES.strong,
};
const SALT_AT = MAGIC.length + 2;
const ID_AT = SALT_AT + 16;
const KEY_AT = ID_AT + 16;
const HEADER_BYTES = KEY_AT + 126;

const idToBytes = (id: string): Bytes =>
  Uint8Array.from(id.replaceAll('-', '').match(/../g) ?? [], (pair) => parseInt(pair, 16));
const bytesToId = (bytes: Uint8Array): string => {
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
};

/** Pieces that are read one after the other. Only the present one is kept. */
function inSequence(pieces: { size: number; load: () => Promise<Uint8Array[]> }[]) {
  let at = 0;
  let start = 0;
  let loaded: { at: number; bytes: Uint8Array } | undefined;
  return async (from: number, to: number): Promise<Uint8Array> => {
    const result = new Uint8Array(to - from);
    for (let position = from; position < to;) {
      const piece = pieces[at];
      if (!piece) throw new CryptoError('invalid-input');
      if (position >= start + piece.size) {
        start += piece.size;
        at += 1;
        continue;
      }
      if (loaded?.at !== at) loaded = { at, bytes: join(await piece.load(), piece.size) };
      const part = loaded.bytes.subarray(position - start, to - start);
      result.set(part, position - from);
      position += part.length;
    }
    return result;
  };
}
function join(parts: Uint8Array[], size: number): Bytes {
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const part of parts) {
    bytes.set(part, at);
    at += part.length;
  }
  if (at !== size) throw new LocalError('damaged-file');
  return bytes;
}

export interface BackupFile {
  itemId: string;
  name: string;
  size: number;
  load: () => Promise<Uint8Array[]>;
}

export function backupContent(
  { items, folders, tags }: Pick<VaultSnapshot, 'items' | 'folders' | 'tags'>,
  history: ReadonlyMap<string, HistoryEntry[]>,
  files: BackupFile[],
): BackupContent {
  return {
    schemaVersion: CONTENT_VERSION,
    createdAt: new Date().toISOString(),
    folders: [...folders.values()].map(({ id, content }) => ({ id, content })),
    tags: [...tags.values()].map(({ id, content }) => ({ id, content })),
    items: [...items.values()].map(({ id, content, trashedAt }) => ({
      id,
      content,
      trashed: trashedAt !== null,
      history: (history.get(id) ?? []).map(({ password, replacedAt }) => ({
        password,
        replacedAt,
      })),
    })),
    files: files.map(({ itemId, name, size }) => ({ itemId, name, size })),
  };
}

/** Encrypted pieces of the file, ready to be saved. */
export async function createBackup(
  password: string,
  content: BackupContent,
  files: BackupFile[],
  onProgress?: (done: number) => void,
): Promise<Bytes[]> {
  const id = crypto.randomUUID();
  const salt = createKdfSalt();
  const key = await backupPasswordKey(password, salt, KDF_PROFILES.strong);
  const { fileKey, wrappedFileKey } = await createBackupFileKey(key, id);
  const list = new TextEncoder().encode(JSON.stringify(content));
  const length = new Uint8Array(4);
  new DataView(length.buffer).setUint32(0, list.length);
  const pieces = [
    { size: 4, load: () => Promise.resolve([length]) },
    { size: list.length, load: () => Promise.resolve([list]) },
    ...files,
  ];
  const size = pieces.reduce((sum, piece) => sum + piece.size, 0);
  const header = join(
    [MAGIC, Uint8Array.of(FORMAT, 2), salt, idToBytes(id), wrappedFileKey],
    HEADER_BYTES,
  );
  const result: Bytes[] = [header];
  let done = 0;
  for await (const segment of encryptFile(fileKey, size, inSequence(pieces))) {
    result.push(segment);
    done += segment.length;
    onProgress?.(Math.min(1, done / size));
  }
  list.fill(0);
  return result;
}

export interface OpenBackup {
  content: BackupContent;
  /** In the order of the list. Only one file is in memory at a time. */
  files: () => AsyncGenerator<{ itemId: string; name: string; bytes: Bytes }, void>;
}

/** Reads and checks everything once before anything is used. */
export async function openBackup(file: Blob, password: string): Promise<OpenBackup> {
  const read = async (start: number, end: number) =>
    new Uint8Array(await file.slice(start, end).arrayBuffer());
  const header = await read(0, HEADER_BYTES);
  const isBackup =
    header.length === HEADER_BYTES && MAGIC.every((byte, index) => header[index] === byte);
  if (!isBackup) throw new LocalError('no-backup');
  const params = PROFILES[header[MAGIC.length + 1] ?? 0];
  if (header[MAGIC.length] !== FORMAT || !params) throw new LocalError('newer-backup');
  const id = bytesToId(header.slice(ID_AT, KEY_AT));
  const key = await backupPasswordKey(password, header.slice(SALT_AT, ID_AT), params);
  // A wrong password ends here.
  const fileKey = await openBackupFileKey(key, id, header.slice(KEY_AT));
  try {
    return await readContent(fileKey, file.size - HEADER_BYTES, (start, end) =>
      read(HEADER_BYTES + start, HEADER_BYTES + end),
    );
  } catch (error) {
    if (error instanceof CryptoError || error instanceof SyntaxError) {
      throw new LocalError('damaged-file');
    }
    throw error;
  }
}

async function readContent(
  fileKey: FileKey,
  size: number,
  read: (start: number, end: number) => Promise<Uint8Array>,
): Promise<OpenBackup> {
  const parts: Bytes[] = [];
  let total = 0;
  let listEnd = 4;
  for await (const part of decryptFile(fileKey, size, read)) {
    // The first segment always holds the length, except in a file that is not ours.
    if (total === 0 && part.length >= 4) {
      listEnd = 4 + new DataView(part.buffer, part.byteOffset).getUint32(0);
    }
    if (total < listEnd) parts.push(part);
    total += part.length;
  }
  if (listEnd > total) throw new LocalError('damaged-file');
  const start = join(
    parts,
    parts.reduce((sum, part) => sum + part.length, 0),
  );
  const list = new TextDecoder('utf-8', { fatal: true }).decode(start.subarray(4, listEnd));
  const parsed = backupContentSchema.safeParse(JSON.parse(list));
  if (!parsed.success) throw new LocalError('newer-backup');
  const content = parsed.data;
  if (listEnd + content.files.reduce((sum, file) => sum + file.size, 0) !== total) {
    throw new LocalError('damaged-file');
  }
  async function* files() {
    const segments = decryptFile(fileKey, size, read);
    let rest: Bytes = new Uint8Array(0);
    const take = async (length: number): Promise<Bytes> => {
      const taken: Uint8Array[] = [];
      for (let missing = length; missing > 0;) {
        if (rest.length === 0) {
          const next = await segments.next();
          if (next.done) throw new LocalError('damaged-file');
          rest = next.value;
        }
        const part = rest.slice(0, missing);
        rest = rest.slice(part.length);
        taken.push(part);
        missing -= part.length;
      }
      return join(taken, length);
    };
    await take(listEnd);
    for (const { itemId, name, size: length } of content.files) {
      yield { itemId, name, bytes: await take(length) };
    }
  }
  return { content, files };
}

export interface RestorePlan {
  edits: Edit[];
  /** Ids of items: in the backup, and in the vault afterwards. */
  itemIds: Map<string, string>;
  added: number;
  present: number;
  trashed: number;
}
/** Adds with new ids and replaces nothing. An id is part of the encryption, and may be in use. */
export function planRestore(
  known: Pick<VaultSnapshot, 'items' | 'folders' | 'tags'>,
  backup: BackupContent,
  withTrash: boolean,
): RestorePlan {
  const names = namesToIds(known);
  const present = knownItems(known);
  const folders = new Map(
    backup.folders.map(({ id, content }) => [id, { id, revision: 0, content }]),
  );
  const tags = new Map(backup.tags.map(({ id, content }) => [id, content.name]));
  const itemIds = new Map<string, string>();
  const edits: Edit[] = [];
  const plan = { added: 0, present: 0, trashed: 0 };
  for (const { id: oldId, trashed, content, history } of backup.items) {
    if (trashed && !withTrash) {
      plan.trashed += 1;
      continue;
    }
    const draft = without(content, 'schemaVersion', 'modifiedAt', 'passwordChangedAt');
    const key = sameKey(draft);
    const same = present.get(key);
    if (same) {
      itemIds.set(oldId, same);
      plan.present += 1;
      continue;
    }
    const id = crypto.randomUUID();
    present.set(key, id);
    itemIds.set(oldId, id);
    plan.added += 1;
    const path = folderPath(folders, content.folderId).map((folder) => folder.content.name);
    edits.push({
      op: 'put-item',
      id,
      basedOn: 0,
      content: {
        ...without(draft, 'conflictOf'),
        folderId: names.folder(path),
        tagIds: content.tagIds.flatMap((tagId) => {
          const name = tags.get(tagId);
          return name ? [names.tag(name)] : [];
        }),
      },
      history,
      passwordChangedAt: passwordFieldOf(content.type) && content.passwordChangedAt,
    });
  }
  // Empty folders too.
  for (const id of folders.keys()) {
    names.folder(folderPath(folders, id).map(({ content }) => content.name));
  }
  return { edits: [...names.edits, ...edits], itemIds, ...plan };
}
