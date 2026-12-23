import { describe, expect, it } from 'vitest';
import { isExtensionPage, pageMessageSchema, pageOf, vaultRequestSchema } from './messages';
import { permissionFor, serverAddress } from './storage';

const ID = 'a'.repeat(32);
const tab = { id: 7 } as chrome.tabs.Tab;
const page = { id: ID, tab, frameId: 0, origin: 'https://a.test', url: 'https://a.test/login' };

describe('who is speaking', () => {
  it('takes the address of a website from the browser', () => {
    expect(pageOf(page, ID)).toEqual({ tabId: 7, url: 'https://a.test/login' });
  });
  it.each([
    ['another extension', { id: 'b'.repeat(32) }],
    ['a frame', { frameId: 3 }],
    ['a page without a tab', { tab: undefined }],
    ['a sandboxed page', { origin: 'null' }],
    ['another origin than the address', { origin: 'https://b.test' }],
    ['a page that is not shown yet', { documentLifecycle: 'prerender' as const }],
    [
      'a page of the extension',
      { origin: `chrome-extension://${ID}`, url: `chrome-extension://${ID}/popup.html` },
    ],
    ['no address', { url: undefined }],
  ])('refuses %s as a website', (_name, change) => {
    expect(pageOf({ ...page, ...change } as Parameters<typeof pageOf>[0], ID)).toBeUndefined();
  });
  it('knows its own pages, and never takes a website for one', () => {
    expect(isExtensionPage({ id: ID, origin: `chrome-extension://${ID}` }, ID)).toBe(true);
    const worker = { id: ID, url: `chrome-extension://${ID}/background.js` };
    expect(isExtensionPage(worker, ID)).toBe(true);
    expect(isExtensionPage({ ...worker, tab }, ID)).toBe(false);
    expect(isExtensionPage({ ...worker, origin: 'https://a.test' }, ID)).toBe(false);
    expect(isExtensionPage({ id: ID, url: 'https://a.test/background.js' }, ID)).toBe(false);
    expect(isExtensionPage({ id: ID }, ID)).toBe(false);
    expect(isExtensionPage(page, ID)).toBe(false);
    expect(isExtensionPage({ id: ID, origin: 'null' }, ID)).toBe(false);
    expect(isExtensionPage({ id: 'b'.repeat(32), origin: `chrome-extension://${ID}` }, ID)).toBe(
      false,
    );
  });
});

describe('what is said', () => {
  it('a website can only report, never ask, and cannot name its own address', () => {
    const submitted = { type: 'submitted', username: 'a', password: 'b' };
    expect(pageMessageSchema.safeParse(submitted).success).toBe(true);
    for (const message of [
      { ...submitted, url: 'https://bank.test' },
      { ...submitted, tabId: 1 },
      { ...submitted, password: 'x'.repeat(10_001) },
      { ...submitted, password: { toString: 'x' } },
      { type: 'credential', id: crypto.randomUUID(), url: 'https://a.test' },
      { type: 'view', query: '', recent: [] },
      { to: 'vault', request: { type: 'lock' } },
      null,
      'page',
    ]) {
      expect(pageMessageSchema.safeParse(message).success).toBe(false);
    }
  });
  it('has no request for the whole vault, a key or the master password', () => {
    for (const type of ['unlock', 'items', 'export', 'key', 'password']) {
      expect(vaultRequestSchema.safeParse({ type }).success).toBe(false);
    }
  });
});

describe('the address of the server', () => {
  it.each([
    ['vault.example.com', 'https://vault.example.com'],
    [' https://vault.example.com/login ', 'https://vault.example.com'],
    ['http://127.0.0.1:3100', 'http://127.0.0.1:3100'],
  ])('%s', (typed, origin) => expect(serverAddress(typed)).toBe(origin));
  it.each([
    '',
    'http://vault.example.com',
    'ftp://a.test',
    'https://a@b.test',
    'javascript:alert(1)//',
    'http://127.0.0.1.evil.test',
  ])('refuses "%s"', (typed) => expect(serverAddress(typed)).toBeUndefined());
  it('asks for this host only', () => {
    expect(permissionFor('http://127.0.0.1:3100')).toBe('http://127.0.0.1/*');
  });
});
