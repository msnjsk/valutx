/**
 * Files that belong to items. They are encrypted and decrypted here, in pieces, and nothing is shown or
 * saved before the last piece was checked. docs/security/SHARING_FILES_BACKUP.md, section 2.
 */
import { ApiError } from '@vaultx/api-client';
import {
  createAttachmentKey,
  decryptFile,
  decryptRecord,
  encryptFile,
  encryptRecord,
  openAttachmentKey,
  sealedFileSize,
  SEGMENT_BYTES,
  CryptoError,
  type VaultKey,
} from '@vaultx/crypto';
import {
  type AttachmentContent,
  attachmentContentSchema,
  type AttachmentRecord,
  CONTENT_VERSION,
} from '@vaultx/validation';
import { LocalError, toBytes, toText } from '@vaultx/vault-client';
import { api } from './api';

type Bytes = Uint8Array<ArrayBuffer>;
export interface VaultFile {
  id: string;
  itemId: string;
  name: string;
  size: number;
  createdAt: string;
  record: AttachmentRecord;
}
/** Where encrypted segments come from: the own vault, or one that was released for reading. */
export type ReadSegment = (
  id: string,
  index: number,
  length: number,
  signal: AbortSignal,
) => Promise<Bytes>;
interface Progress {
  signal: AbortSignal;
  /** From 0 to 1. */
  onProgress?: ((done: number) => void) | undefined;
}

const wait = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const stop = () => {
      clearTimeout(timer);
      reject(new DOMException('Stopped', 'AbortError'));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', stop);
      resolve();
    }, ms);
    if (signal.aborted) stop();
    else signal.addEventListener('abort', stop, { once: true });
  });

/** A large file takes many requests. A busy server or a short break must not end it. */
export async function patiently<T>(work: () => Promise<T>, signal: AbortSignal): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      signal.throwIfAborted();
      return await work();
    } catch (error) {
      const isAnswer = error instanceof ApiError;
      const mayPass = isAnswer ? error.status === 429 || error.status >= 500 : true;
      if (signal.aborted || !mayPass || attempt >= 4) throw error;
      const seconds = isAnswer ? (error.retryAfterSeconds ?? attempt) : attempt;
      await wait(Math.min(seconds, 60) * 1000, signal);
    }
  }
}

/** The names, for the files whose encrypted description fits to what the server says. */
export async function readFiles(
  key: VaultKey,
  records: AttachmentRecord[],
): Promise<{ files: VaultFile[]; unreadable: number }> {
  const files: VaultFile[] = [];
  await Promise.all(
    records.map(async (record) => {
      try {
        const purpose = { purpose: 'attachment-metadata', recordId: record.id } as const;
        const bytes = await decryptRecord(key, purpose, toBytes(record.metadata));
        const content = attachmentContentSchema.parse(JSON.parse(new TextDecoder().decode(bytes)));
        const { itemId, name, size } = content;
        if (itemId !== record.itemId || sealedFileSize(size) !== record.size) return;
        files.push({ id: record.id, itemId, name, size, createdAt: record.createdAt, record });
      } catch {
        // Counted below.
      }
    }),
  );
  files.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.name.localeCompare(b.name));
  return { files, unreadable: records.length - files.length };
}

/** Characters that hide or turn around parts of a name, for example its real ending. */
export const cleanName = (name: string) =>
  name
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}/\\]/gu, '')
    .trim()
    .slice(0, 255) || 'file';

export async function uploadFile(
  key: VaultKey,
  itemId: string,
  file: Blob & { name: string },
  { signal, onProgress }: Progress,
): Promise<void> {
  const id = crypto.randomUUID();
  const { fileKey, wrappedFileKey } = await createAttachmentKey(key, id);
  const content: AttachmentContent = {
    schemaVersion: CONTENT_VERSION,
    itemId,
    name: cleanName(file.name),
    size: file.size,
  };
  const metadata = await encryptRecord(
    key,
    { purpose: 'attachment-metadata', recordId: id },
    new TextEncoder().encode(JSON.stringify(content)),
  );
  const size = sealedFileSize(file.size);
  await api.createAttachment({
    id,
    itemId,
    keyVersion: key.keyVersion,
    metadata: toText(metadata),
    wrappedFileKey: toText(wrappedFileKey),
    size,
  });
  try {
    const read = async (start: number, end: number) =>
      new Uint8Array(await file.slice(start, end).arrayBuffer());
    let index = 0;
    for await (const segment of encryptFile(fileKey, file.size, read)) {
      const at = index;
      await patiently(() => api.writeSegment(id, at, segment, signal), signal);
      index += 1;
      onProgress?.(Math.min(1, (index * SEGMENT_BYTES) / size));
    }
    await patiently(() => api.completeAttachment(id), signal);
  } catch (error) {
    // If this fails too, the server forgets the unfinished file after a day.
    await api.deleteAttachment(id).catch(() => undefined);
    throw error;
  }
}

/** The complete, checked content. In memory only: a browser may write large blobs to the disk. */
export async function downloadFile(
  key: VaultKey,
  file: VaultFile,
  { signal, onProgress }: Progress,
  readSegment: ReadSegment = api.readSegment,
): Promise<Bytes[]> {
  const { id, record, size } = file;
  const read = (start: number, end: number) =>
    patiently(
      () => readSegment(id, Math.floor(start / SEGMENT_BYTES), end - start, signal),
      signal,
    );
  const parts: Bytes[] = [];
  let done = 0;
  try {
    const fileKey = await openAttachmentKey(key, id, toBytes(record.wrappedFileKey));
    for await (const part of decryptFile(fileKey, record.size, read)) {
      parts.push(part);
      done += part.length;
      onProgress?.(size === 0 ? 1 : done / size);
    }
  } catch (error) {
    throw error instanceof CryptoError ? new LocalError('damaged-file') : error;
  }
  if (done !== size) throw new LocalError('damaged-file');
  return parts;
}

/** Always as plain bytes, so that a file never opens as a page of this server. */
export function saveFile(parts: BlobPart[], name: string): void {
  const url = URL.createObjectURL(new Blob(parts, { type: 'application/octet-stream' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = cleanName(name);
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function sizeText(bytes: number): string {
  const units = ['B', 'KiB', 'MiB', 'GiB'];
  let at = 0;
  let value = bytes;
  while (value >= 1024 && at < units.length - 1) {
    value /= 1024;
    at += 1;
  }
  return `${value.toLocaleString(undefined, { maximumFractionDigits: at === 0 ? 0 : 1 })} ${units[at]}`;
}
