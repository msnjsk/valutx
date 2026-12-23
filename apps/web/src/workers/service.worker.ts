/**
 * Lets the page open without the server. It keeps the program only: one document, which is the same
 * for every page of the vault and has no data of the user, its scripts and styles, and the key
 * derivation worker. Requests to /api are never touched, so no answer can end up in the cache.
 */
import type { StoreMessage } from '@/lib/shell';

interface LifeEvent extends Event {
  waitUntil(work: Promise<unknown>): void;
}
interface FetchEvent extends LifeEvent {
  request: Request;
  respondWith(response: Promise<Response>): void;
}
const worker = self as unknown as {
  skipWaiting(): Promise<void>;
  clients: { claim(): Promise<void> };
  location: Location;
  addEventListener(type: string, listener: (event: never) => void): void;
};

const CACHE = 'vaultx-shell-1';
const PAGE = '/';
/** Without a hash in the name, so a new version has the same address. */
const FIXED = ['/kdf-worker.js', '/icon.svg'];
const SHARED = '/s';
const ACCOUNT = ['/login', '/register', '/recover'];
const isHashed = (path: string) => path.startsWith('/_next/static/');
const TIMEOUT = 5000;

const inTime = (work: Promise<Response>) =>
  Promise.race([
    work,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Too slow')), TIMEOUT)),
  ]);

/** The server first, always. The kept page is only for when there is no answer. */
async function page(request: Request, path: string): Promise<Response> {
  let answer: Response | undefined;
  try {
    answer = await inTime(fetch(request));
    if (answer.status < 500) return answer;
  } catch {
    // Below.
  }
  const kept = await caches.match(PAGE, { cacheName: CACHE });
  // A shared link has its key in the address, which must not end up on another page.
  if (!kept || path === SHARED) return answer ?? Response.error();
  // Signing in needs the server. The vault may still open from its copy.
  return ACCOUNT.includes(path) ? Response.redirect(PAGE, 302) : kept;
}

async function asset(request: Request, path: string): Promise<Response> {
  const kept = await caches.match(path, { cacheName: CACHE });
  if (kept && isHashed(path)) return kept;
  try {
    const answer = await fetch(request);
    return answer.ok || !kept ? answer : kept;
  } catch {
    return kept ?? Response.error();
  }
}

/** The present version of everything, and nothing else. A failure leaves the former version. */
async function store(assets: string[]): Promise<void> {
  const document = await fetch(PAGE, { cache: 'reload' });
  if (!document.ok || document.redirected) throw new Error('No page');
  const text = await document.clone().text();
  const inPage = text.match(/\/_next\/static\/[\w./~%()[\]-]+/g) ?? [];
  const paths = [...new Set([...inPage, ...assets.filter(isHashed), ...FIXED])];
  const cache = await caches.open(CACHE);
  await Promise.all(
    paths.map(async (path) => {
      if (isHashed(path) && (await cache.match(path))) return;
      const answer = await fetch(path);
      if (!answer.ok) throw new Error('No file');
      await cache.put(path, answer);
    }),
  );
  // Last, so that a kept document always has its scripts.
  await cache.put(PAGE, document);
  const known = new Set([PAGE, ...paths]);
  for (const request of await cache.keys()) {
    if (!known.has(new URL(request.url).pathname)) await cache.delete(request);
  }
}

worker.addEventListener('install', (event: LifeEvent) => event.waitUntil(worker.skipWaiting()));
worker.addEventListener('activate', (event: LifeEvent) => event.waitUntil(worker.clients.claim()));
worker.addEventListener('message', (event: LifeEvent & MessageEvent<StoreMessage>) => {
  const work = async () => {
    await store(event.data.assets).catch(() => undefined);
    const kept = await caches.match(PAGE, { cacheName: CACHE });
    event.ports[0]?.postMessage(kept !== undefined);
  };
  event.waitUntil(work());
});
worker.addEventListener('fetch', (event: FetchEvent) => {
  const { request } = event;
  const { origin, pathname } = new URL(request.url);
  if (request.method !== 'GET' || origin !== worker.location.origin) return;
  if (pathname.startsWith('/api/')) return;
  if (request.mode === 'navigate') event.respondWith(page(request, pathname));
  else if (isHashed(pathname) || FIXED.includes(pathname)) {
    event.respondWith(asset(request, pathname));
  }
});
