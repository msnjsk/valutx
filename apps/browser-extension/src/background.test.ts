import { beforeEach, describe, expect, it, vi } from 'vitest';

const ID = 'a'.repeat(32);
type Listener = (message: unknown, sender: unknown) => unknown;
let heard: Listener;
const listen = { addListener: vi.fn() };
let isAllowed = true;
let local: Record<string, unknown>;
const calls = { vault: vi.fn(), badge: vi.fn(), register: vi.fn(), access: vi.fn() };
let changed: (changes: object) => void;

beforeEach(async () => {
  vi.resetModules();
  for (const call of Object.values(calls)) call.mockReset();
  local = { server: 'https://vault.test' };
  isAllowed = true;
  calls.vault.mockImplementation(async ({ request }) =>
    request.type === 'page'
      ? { ok: true, value: { count: 2, suggestion: false } }
      : { ok: true, value: null },
  );
  vi.stubGlobal('chrome', {
    runtime: {
      id: ID,
      sendMessage: calls.vault,
      onMessage: { addListener: (l: Listener) => (heard = l) },
      onInstalled: listen,
      onStartup: listen,
    },
    storage: {
      local: {
        get: async () => local,
        set: vi.fn(),
        setAccessLevel: calls.access,
        onChanged: { addListener: (l: typeof changed) => (changed = l) },
      },
      session: { get: async () => ({}), remove: vi.fn(), setAccessLevel: calls.access },
    },
    action: {
      setBadgeBackgroundColor: vi.fn(),
      setBadgeText: calls.badge.mockResolvedValue(undefined),
    },
    tabs: { onRemoved: listen, query: async () => [{ id: 1 }] },
    permissions: { contains: async () => isAllowed, onAdded: listen, onRemoved: listen },
    scripting: {
      getRegisteredContentScripts: async () => [],
      registerContentScripts: calls.register,
    },
  });
  await import('./background');
});
const website = (url: string) => ({
  id: ID,
  tab: { id: 1 },
  frameId: 0,
  url,
  origin: new URL(url).origin,
});
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

describe('the service worker', () => {
  it('passes the address of the browser on, and answers a website nothing', async () => {
    const message = { type: 'submitted', username: 'ada', password: 'one' };
    expect(heard(message, website('https://a.test/x'))).toBeUndefined();
    await settle();
    expect(calls.vault.mock.calls[0]?.[0]).toEqual({
      to: 'vault',
      request: { ...message, tabId: 1, url: 'https://a.test/x' },
    });
    expect(calls.badge).toHaveBeenLastCalledWith({ tabId: 1, text: '2' });
  });
  it('takes nothing from the vault itself, where the master password is typed', async () => {
    heard(
      { type: 'submitted', username: 'ada', password: 'master' },
      website('https://vault.test/login'),
    );
    await settle();
    expect(calls.vault).not.toHaveBeenCalled();
  });
  it('a website cannot use the ways of the extension', async () => {
    heard({ to: 'vault', request: { type: 'lock' } }, website('https://a.test'));
    heard({ to: 'extension', type: 'locked', signedOut: true }, website('https://a.test'));
    await settle();
    expect(calls.vault).not.toHaveBeenCalled();
    expect(calls.badge).not.toHaveBeenCalled();
  });
  it('runs in websites only if allowed, in the main frame, and never in the vault', async () => {
    changed({ server: {} });
    await settle();
    expect(calls.register.mock.calls[0]?.[0][0]).toMatchObject({
      allFrames: false,
      excludeMatches: ['https://vault.test/*'],
    });
    calls.register.mockClear();
    isAllowed = false;
    changed({ server: {} });
    await settle();
    expect(calls.register).not.toHaveBeenCalled();
  });
  it('closes the storage to scripts in websites', () => {
    expect(calls.access).toHaveBeenCalledTimes(2);
    expect(calls.access).toHaveBeenCalledWith({ accessLevel: 'TRUSTED_CONTEXTS' });
  });
});
