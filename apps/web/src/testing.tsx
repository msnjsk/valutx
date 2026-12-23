/** For tests only: a server that answers from a table, and the derivation in a thread. */
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { TooltipProvider } from '@vaultx/ui';
import type { Session } from '@vaultx/validation';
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
    const { status = 200, json } = routes[route]?.(body) ?? refuse(500, 'none');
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
  };
}

export const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={new QueryClient()}>
    <TooltipProvider>
      <VaultProvider>{children}</VaultProvider>
    </TooltipProvider>
  </QueryClientProvider>
);
