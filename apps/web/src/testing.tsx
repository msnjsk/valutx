/** For tests only: a server that answers from a table, and the derivation in a thread. */
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { TooltipProvider } from '@vaultx/ui';
import {
  type AttachmentRecord,
  createAttachmentRequestSchema,
  type PasswordHistory,
  type Session,
  vaultChangesRequestSchema,
  type VaultRecord,
} from '@vaultx/validation';
import type { ReactNode } from 'react';
import { vi } from 'vitest';
import { createAccountKeys, type KdfRequest } from '@vaultx/vault-client';
import { VaultProvider } from '@/lib/vault';

const THREAD = `
const { parentPort, workerData } = require('node:worker_threads');
parentPort.on('message', async ({ use, password, salt, params }) => {
  const derive = await import(workerData);
  const uses = {
    master: derive.deriveKeysFromPassword,
    share: derive.deriveSharePassword,
    backup: derive.deriveBackupKey,
  };
  try {
    parentPort.postMessage({ ok: true, result: await uses[use](password, salt, params) });
  } catch (error) {
    parentPort.postMessage({ ok: false, code: error.code });
  }
});`;
const PASSWORD_MODULE = pathToFileURL(
  createRequire(path.join(process.cwd(), 'package.json')).resolve('@vaultx/crypto/password'),
).href;

/** The real derivation in a real thread, with the interface of a browser worker. */
class ThreadWorker {
  onmessage: ((event: { data: unknown }) => void) | null = null;
  private readonly thread = new Worker(THREAD, { eval: true, workerData: PASSWORD_MODULE });
  postMessage(request: KdfRequest) {
    this.thread.on('message', (data) => this.onmessage?.({ data }));
    this.thread.postMessage(request);
  }
  terminate() {
    void this.thread.terminate();
  }
}

export interface Call {
  route: string;
  body: string;
  bytes?: Uint8Array<ArrayBuffer>;
}
type Route = (body: string, bytes: Uint8Array<ArrayBuffer>) => Answer;
type Answer = { status?: number; json?: unknown; bytes?: Uint8Array<ArrayBuffer> };

export const refuse = (status: number, code: string): Answer => ({
  status,
  json: { error: { code, message: 'x', requestId: 'r' } },
});

/** Routes are "METHOD /path". Everything else is answered with 500. */
export function stubServer(...tables: Record<string, Route>[]): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal('Worker', ThreadWorker);
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const route = `${init.method} ${url.replace('/api/v1', '')}`;
    const body = typeof init.body === 'string' ? init.body : '';
    const sent = init.body instanceof Uint8Array ? new Uint8Array(init.body) : new Uint8Array(0);
    calls.push({ route, body, ...(sent.length > 0 ? { bytes: sent } : {}) });
    const names = [route, route.split('?', 1)[0] ?? ''];
    const found = names.flatMap((name) => tables.map((routes) => routes[name])).find(Boolean);
    const answer = found?.(body, sent) ?? refuse(500, 'none');
    const { status = 200, json, bytes } = answer;
    return new Response(bytes ?? (json === undefined ? null : JSON.stringify(json)), { status });
  });
  return calls;
}

export async function accountWith(password: string): Promise<Session> {
  const id = { userId: crypto.randomUUID(), vaultId: crypto.randomUUID(), keyVersion: 1 };
  const { credentials } = await createAccountKeys(password, id);
  return {
    sessionId: crypto.randomUUID(),
    deviceId: crypto.randomUUID(),
    user: { id: id.userId, email: 'ada@test.invalid' },
    kdf: credentials.kdf,
    kdfSalt: credentials.kdfSalt,
    vault: { id: id.vaultId, keyVersion: 1, wrappedVaultKey: credentials.wrappedVaultKey },
    twoFactorEnabled: false,
    isAdmin: false,
    recoveryKeyCreatedAt: null,
    autoLockSeconds: 300,
    trashRetentionDays: 30,
    passwordHistoryLimit: 20,
    clipboardClearSeconds: 30,
    breachCheckEnabled: false,
    breachCheckAvailable: true,
    shareMailEnabled: true,
    vaultStorage: 'test',
  };
}

export const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={new QueryClient()}>
    <TooltipProvider>
      <VaultProvider>{children}</VaultProvider>
    </TooltipProvider>
  </QueryClientProvider>
);

/** The part of the vault API that the pages need. Tests can change `records` like a bad server. */
export function fakeVault() {
  const records = new Map<string, VaultRecord>();
  const history: (PasswordHistory['entries'][number] & { itemId: string })[] = [];
  const state = { revision: 0 };
  const createdAt = new Date().toISOString();
  const change = (body: string): Answer => {
    const { keyVersion, changes } = vaultChangesRequestSchema.parse(JSON.parse(body));
    const outdated = changes.some(
      ({ id, expectedRevision }) => (records.get(id)?.revision ?? 0) !== expectedRevision,
    );
    if (outdated) return refuse(409, 'outdated');
    const before = [...records];
    for (const entry of changes) {
      const { id, op } = entry;
      const old = records.get(id);
      const base = { id, revision: (state.revision += 1), keyVersion, createdAt };
      if (op === 'put-item') {
        const { ciphertext, folderId, tagIds } = entry;
        const trashedAt = old?.kind === 'item' ? old.trashedAt : null;
        records.set(id, { ...base, kind: 'item', ciphertext, folderId, tagIds, trashedAt });
        for (const old of [entry.olderHistory ?? [], entry.history ?? []].flat()) {
          history.push({ ...old, keyVersion, itemId: id });
        }
      } else if (op === 'put-folder') {
        const { ciphertext, parentId } = entry;
        records.set(id, { ...base, kind: 'folder', ciphertext, parentId });
      } else if (op === 'put-tag') {
        records.set(id, { ...base, kind: 'tag', ciphertext: entry.ciphertext });
      } else if (old?.kind === 'item' && (op === 'trash-item' || op === 'restore-item')) {
        records.set(id, { ...old, ...base, trashedAt: op === 'trash-item' ? createdAt : null });
      } else if (old) {
        records.set(id, { ...old, ...base, ciphertext: null });
      }
    }
    // Like the server: nothing may point to something that is deleted.
    const gone = (id: string | null) => id !== null && records.get(id)?.ciphertext === null;
    const isLost = [...records.values()].some((record) =>
      record.ciphertext === null || record.kind === 'tag'
        ? false
        : record.kind === 'folder'
          ? gone(record.parentId)
          : gone(record.folderId) || record.tagIds.some(gone),
    );
    if (isLost) {
      records.clear();
      for (const [id, record] of before) records.set(id, record);
      return refuse(409, 'outdated');
    }
    return { json: { revision: state.revision } };
  };
  const routes: Record<string, (body: string) => Answer> = {
    // Everything each time. The page has to cope with entries that it knows.
    'GET /vault/changes': () => ({
      json: {
        records: [...records.values()].sort((a, b) => a.revision - b.revision),
        revision: state.revision,
        more: false,
      },
    }),
    'POST /vault/changes': change,
    'GET /vault/history': () => ({ json: { entries: history, more: false } }),
  };
  const historyRoute = (itemId: string) => {
    routes[`GET /vault/items/${itemId}/history`] = () => ({
      json: {
        entries: history
          .filter((entry) => entry.itemId === itemId)
          .map(({ id, keyVersion, ciphertext }) => ({ id, keyVersion, ciphertext })),
      },
    });
  };
  return { records, history, state, routes, historyRoute };
}

/** /vault/attachments, in memory. Tests can change what is stored. */
export function fakeFiles() {
  interface Entry {
    record: AttachmentRecord;
    segments: Uint8Array<ArrayBuffer>[];
    complete: boolean;
  }
  const entries = new Map<string, Entry>();
  const PATH = /^(\w+) \/vault\/attachments\/([\da-f-]{36})(?:\/(complete|segments\/(\d+)))?$/;
  const fake = {
    entries,
    onSegment: undefined as (() => Answer | undefined) | undefined,
    routes: new Proxy<Record<string, Route>>(
      {
        'GET /vault/attachments': () => ({
          json: {
            attachments: [...entries.values()].filter((e) => e.complete).map((e) => e.record),
            usedBytes: [...entries.values()].reduce((sum, { record }) => sum + record.size, 0),
            quotaBytes: 2 ** 30,
            maxFileBytes: 50 * 2 ** 20,
          },
        }),
        'POST /vault/attachments': (body) => {
          const input = createAttachmentRequestSchema.parse(JSON.parse(body));
          const record = { ...input, createdAt: new Date().toISOString() };
          entries.set(input.id, { record, segments: [], complete: false });
          return { status: 204 };
        },
      },
      {
        ownKeys: (known) => Reflect.ownKeys(known),
        get: (known, name) => {
          if (typeof name !== 'string') return undefined;
          const [, method, id = '', action, index] = PATH.exec(name) ?? [];
          const entry = entries.get(id);
          if (!entry) return known[name];
          return (_body: string, bytes: Uint8Array<ArrayBuffer>): Answer => {
            if (method === 'DELETE') entries.delete(id);
            else if (action === 'complete') entry.complete = true;
            else if (method === 'GET') return { bytes: entry.segments[Number(index)] ?? bytes };
            else {
              const refused = fake.onSegment?.();
              if (refused) return refused;
              entry.segments[Number(index)] = bytes;
            }
            return { status: 204 };
          };
        },
      },
    ),
  };
  return fake;
}
