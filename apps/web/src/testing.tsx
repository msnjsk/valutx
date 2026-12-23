/** For tests only: a server that answers from a table, and the derivation in a thread. */
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { TooltipProvider } from '@vaultx/ui';
import {
  type PasswordHistory,
  type Session,
  vaultChangesRequestSchema,
  type VaultRecord,
} from '@vaultx/validation';
import type { ReactNode } from 'react';
import { vi } from 'vitest';
import { createAccountKeys } from '@/lib/keys';
import { VaultProvider } from '@/lib/vault';
import type { KdfRequest } from '@/workers/kdf.worker';

const THREAD = `
const { parentPort, workerData } = require('node:worker_threads');
parentPort.on('message', async ({ password, salt, params }) => {
  const { deriveKeysFromPassword } = await import(workerData);
  try {
    const keys = await deriveKeysFromPassword(password, salt, params);
    parentPort.postMessage({ ok: true, ...keys });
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
}
type Answer = { status?: number; json?: unknown };

export const refuse = (status: number, code: string): Answer => ({
  status,
  json: { error: { code, message: 'x', requestId: 'r' } },
});

/** Routes are "METHOD /path". Everything else is answered with 500. */
export function stubServer(routes: Record<string, (body: string) => Answer>): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal('Worker', ThreadWorker);
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const route = `${init.method} ${url.replace('/api/v1', '')}`;
    const body = typeof init.body === 'string' ? init.body : '';
    calls.push({ route, body });
    const { status = 200, json } =
      routes[route]?.(body) ?? routes[route.split('?', 1)[0] ?? '']?.(body) ?? refuse(500, 'none');
    return new Response(json === undefined ? null : JSON.stringify(json), { status });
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
    recoveryKeyCreatedAt: null,
    autoLockSeconds: 300,
    trashRetentionDays: 30,
    passwordHistoryLimit: 20,
    clipboardClearSeconds: 30,
    breachCheckEnabled: false,
    breachCheckAvailable: true,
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
        if (entry.history) history.push({ ...entry.history, keyVersion, itemId: id });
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
