import { emptyDraft, type VaultItem } from '@vaultx/vault-client';
import { describe, expect, it } from 'vitest';
import { isSameSite, loginsFor, siteOf } from './match';

const login = (url: string, more: Partial<VaultItem> = {}): VaultItem => ({
  id: crypto.randomUUID(),
  revision: 1,
  createdAt: '2026-12-23T00:00:00.000Z',
  trashedAt: null,
  content: {
    ...emptyDraft('login'),
    schemaVersion: 1,
    modifiedAt: '2026-12-23T00:00:00.000Z',
    title: url,
    values: { url },
  },
  ...more,
});
const fits = (saved: string, page: string) => {
  const site = siteOf(page);
  return site !== undefined && loginsFor([login(saved)], site).length === 1;
};

describe('which login belongs to which page', () => {
  it.each([
    ['https://example.com', 'https://example.com/login?next=1'],
    ['example.com', 'https://example.com/'],
    ['https://example.com', 'https://accounts.example.com/'],
    ['https://www.example.co.uk', 'https://login.example.co.uk/'],
    ['http://127.0.0.1:8080', 'http://127.0.0.1:8080/login'],
    ['http://nas.local', 'http://nas.local/'],
    ['https://EXAMPLE.com', 'https://example.com/'],
  ])('%s is for %s', (saved, page) => expect(fits(saved, page)).toBe(true));

  it.each([
    ['another owner', 'https://example.com', 'https://example.com.evil.test/'],
    ['a name that only ends the same', 'https://example.com', 'https://notexample.com/'],
    ['the name before an @', 'https://example.com', 'https://example.com@evil.test/'],
    ['the name in the path', 'https://example.com', 'https://evil.test/example.com'],
    ['a shared public ending', 'https://a.co.uk', 'https://b.co.uk/'],
    ['another customer of one host', 'https://alice.github.io', 'https://mallory.github.io/'],
    ['no encryption', 'https://example.com', 'http://example.com/'],
    ['another scheme', 'http://example.com', 'https://example.com/'],
    ['another port', 'https://example.com', 'https://example.com:8443/'],
    ['another port on this computer', 'http://127.0.0.1:8080', 'http://127.0.0.1:3000/'],
    ['another address in the network', 'http://192.168.1.2', 'http://192.168.1.3/'],
    ['another machine with an ending on no list', 'http://nas.lan', 'http://printer.nas.lan/'],
    ['similar letters', 'https://apple.com', 'https://аpple.com/'],
    ['a final dot', 'https://example.com', 'https://example.com./'],
    ['a file', 'https://example.com', 'file:///example.com'],
    ['a page of the browser', 'https://example.com', 'chrome://settings'],
    ['an embedded page', 'https://example.com', 'data:text/html,example.com'],
  ])('not for %s', (_reason, saved, page) => expect(fits(saved, page)).toBe(false));

  it('puts the exact host first and leaves out the trash and other kinds', () => {
    const items = [
      login('https://example.com'),
      login('https://mail.example.com'),
      login('https://example.com', { trashedAt: '2026-12-23T00:00:00.000Z' }),
    ];
    const note = login('https://example.com');
    note.content = { ...note.content, type: 'api-credential' };
    const page = siteOf('https://mail.example.com/x');
    if (!page) throw new Error('No page');
    const titles = loginsFor([...items, note], page).map(({ content }) => content.title);
    expect(titles).toEqual(['https://mail.example.com', 'https://example.com']);
  });

  it('works in both directions', () => {
    const [a, b] = [siteOf('https://a.example.com'), siteOf('https://b.example.com')];
    if (!a || !b) throw new Error('No site');
    expect(isSameSite(a, b) && isSameSite(b, a)).toBe(true);
  });
});
