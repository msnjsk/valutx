import { beforeAll, beforeEach, expect, it, vi } from 'vitest';

type Listener = (event: unknown) => void;
const listeners: Record<string, Listener> = {};
const kept = new Map<string, Response>();
const PAGE = '<script src="/_next/static/chunks/a.js"></script>"/_next/static/css/b.css"';
let online: (path: string) => Response;
let asked: string[] = [];
const pathOf = (request: RequestInfo | URL) =>
  new URL(typeof request === 'object' && 'url' in request ? request.url : request, location.origin)
    .pathname;
const cache = {
  match: async (path: RequestInfo) => kept.get(pathOf(path))?.clone(),
  put: async (path: RequestInfo, answer: Response) => void kept.set(pathOf(path), answer),
  keys: async () => [...kept.keys()].map((path) => ({ url: location.origin + path })),
  delete: async ({ url }: { url: string }) => kept.delete(pathOf(url)),
};

beforeAll(async () => {
  vi.stubGlobal('caches', { open: async () => cache, match: cache.match });
  vi.stubGlobal('fetch', async (request: RequestInfo) => {
    asked.push(pathOf(request));
    return online(pathOf(request));
  });
  vi.spyOn(self, 'addEventListener').mockImplementation((type: string, listener: unknown) => {
    listeners[type] = listener as Listener;
  });
  await import('./service.worker');
});
beforeEach(() => {
  kept.clear();
  asked = [];
  online = (path) => new Response(path === '/' ? PAGE : `new ${path}`);
});

let told: boolean | undefined;
async function store(assets: string[]) {
  let work: Promise<unknown> = Promise.resolve();
  listeners['message']?.({
    data: { assets },
    ports: [{ postMessage: (kept: boolean) => (told = kept) }],
    waitUntil: (task: Promise<unknown>) => (work = task),
  });
  await work;
}
/** Undefined: the worker leaves the request alone. */
async function request(path: string, { mode = 'cors', method = 'GET' } = {}) {
  let answer: Promise<Response> | undefined;
  listeners['fetch']?.({
    request: { url: new URL(path, location.origin).href, mode, method },
    respondWith: (response: Promise<Response>) => (answer = response),
  });
  return answer;
}
const offline = () => {
  online = () => {
    throw new TypeError('Failed to fetch');
  };
};

it('keeps the page and its files, and nothing from the API', async () => {
  await store(['/_next/static/chunks/lazy.js', '/api/v1/auth/session', '/api/v1/vault/changes']);
  expect([...kept.keys()].sort()).toEqual([
    '/',
    '/_next/static/chunks/a.js',
    '/_next/static/chunks/lazy.js',
    '/_next/static/css/b.css',
    '/icon.svg',
    '/kdf-worker.js',
  ]);
});

it('never touches the API, other servers, or requests that change something', async () => {
  await store([]);
  expect(await request('/api/v1/auth/session')).toBeUndefined();
  expect(await request('/api/v1/vault/changes', { mode: 'navigate' })).toBeUndefined();
  expect(await request('https://example.org/_next/static/x.js')).toBeUndefined();
  expect(await request('/login', { method: 'POST', mode: 'navigate' })).toBeUndefined();
});

it('opens every page of the vault without the server', async () => {
  await store([]);
  offline();
  const page = await request('/logins', { mode: 'navigate' });
  expect(await page?.text()).toBe(PAGE);
  const script = await request('/_next/static/chunks/a.js');
  expect(await script?.text()).toBe('new /_next/static/chunks/a.js');
  expect(await (await request('/kdf-worker.js'))?.text()).toBe('new /kdf-worker.js');
});

it('asks the server first for the page, so that a new version arrives', async () => {
  await store([]);
  online = (path) => new Response(`newer ${path}`);
  expect(await (await request('/', { mode: 'navigate' }))?.text()).toBe('newer /');
  expect(await (await request('/kdf-worker.js'))?.text()).toBe('newer /kdf-worker.js');
});

it('uses the kept page while the web server is down behind the proxy', async () => {
  await store([]);
  online = () => new Response('Bad gateway', { status: 502 });
  expect(await (await request('/', { mode: 'navigate' }))?.text()).toBe(PAGE);
});

it('drops the files of an older version', async () => {
  await store(['/_next/static/chunks/old.js']);
  await store([]);
  expect(kept.has('/_next/static/chunks/old.js')).toBe(false);
  // Files with a hash in the name are not loaded twice.
  expect(asked.filter((path) => path === '/_next/static/chunks/a.js')).toHaveLength(1);
});

it('keeps the former version when a file of the new one is missing', async () => {
  await store([]);
  online = (path) =>
    path === '/' ? new Response('/_next/static/chunks/new.js') : new Response('', { status: 404 });
  await store([]);
  expect(told).toBe(true);
  offline();
  expect(await (await request('/', { mode: 'navigate' }))?.text()).toBe(PAGE);
  expect(kept.has('/_next/static/chunks/a.js')).toBe(true);
});

it('says so when nothing could be kept', async () => {
  offline();
  await store([]);
  expect(told).toBe(false);
});
