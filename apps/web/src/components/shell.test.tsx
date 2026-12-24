import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TooltipProvider } from '@vaultx/ui';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { VaultLink } from '@/lib/navigate';
import { findPage } from '@/lib/navigation';
import { CommandSearch } from './command-search';
import { SidebarNav } from './sidebar-nav';
import { SyncStatus } from './sync-status';
import { ThemeMenu } from './theme-menu';

vi.mock('next/navigation', () => ({ usePathname: () => '/logins' }));

const show = vi.hoisted(() => vi.fn());
vi.mock('./vault/item-panel', () => ({ useItemPanel: () => ({ show }) }));
const session = vi.hoisted(() => ({ isAdmin: false }));
vi.mock('@/lib/vault', () => ({ useSession: () => session, useVault: () => ({}) }));
const data = vi.hoisted((): Record<string, unknown> => ({}));
vi.mock('@/lib/vault-data', () => {
  const content = { type: 'login', title: 'Ferry', values: {}, folderId: null, tagIds: [] };
  const item = { id: 'one', trashedAt: null, content };
  const gone = { id: 'two', trashedAt: '2026-01-01', content };
  const items = new Map([item, gone].map((entry) => [entry.id, entry]));
  Object.assign(data, { items, folders: new Map(), tags: new Map() });
  return { useVaultData: () => data };
});

beforeEach(() => {
  // jsdom has no layout; Radix and the palette only need these to exist.
  Element.prototype.scrollIntoView = () => undefined;
  Element.prototype.hasPointerCapture = () => false;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('SidebarNav', () => {
  it('shows the administration to administrators only', () => {
    const { rerender } = render(<SidebarNav />);
    expect(screen.queryByRole('link', { name: 'Administration' })).toBeNull();
    rerender(<SidebarNav isAdmin />);
    expect(screen.getByRole('link', { name: 'Administration' })).toBeDefined();
  });

  it('links to every main section and marks the current one', () => {
    render(<SidebarNav />);
    const nav = within(screen.getByRole('navigation', { name: 'Main' }));
    for (const name of [
      'Vault',
      'Favourites',
      'All items',
      'Logins',
      'Secure notes',
      'Cards',
      'Identities',
      'Wi-Fi',
      'API credentials',
      'Software licenses',
      'Folders',
      'Security centre',
      'Generator',
      'Trash',
      'Settings',
    ]) {
      expect(nav.getByRole('link', { name })).toBeDefined();
    }
    const current = nav.getAllByRole('link').filter((link) => link.hasAttribute('aria-current'));
    expect(current.map((link) => link.textContent)).toEqual(['Logins']);
  });
});

describe('CommandSearch', () => {
  it('opens with Ctrl+K, filters, and navigates from the keyboard', async () => {
    const user = userEvent.setup();
    render(<CommandSearch />);
    await user.keyboard('{Control>}k{/Control}');
    await user.type(screen.getByRole('combobox'), 'se');
    // "Secure notes", "Security centre", "Settings": move down once.
    await user.keyboard('{ArrowDown}{Enter}');
    expect(window.location.pathname).toBe('/security');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('finds items of the open vault, but none in the trash', async () => {
    const user = userEvent.setup();
    render(<CommandSearch />);
    await user.keyboard('{Control>}k{/Control}');
    await user.type(screen.getByRole('combobox'), 'ferry');
    expect(screen.getAllByRole('option')).toHaveLength(1);
    await user.keyboard('{Enter}');
    expect(show).toHaveBeenCalledExactlyOnceWith('one');
  });
});

describe('ThemeMenu', () => {
  it('applies the theme and stores it in a cookie for the next server render', async () => {
    const user = userEvent.setup();
    render(<ThemeMenu initialTheme="system" />);
    await user.click(screen.getByRole('button', { name: 'Theme: System' }));
    await user.click(screen.getByRole('menuitemradio', { name: 'Dark' }));
    expect(document.documentElement.dataset['theme']).toBe('dark');
    expect(document.cookie).toContain('vaultx-theme=dark');
  });
});

describe('SyncStatus', () => {
  const time = '2026-12-23T10:00:00.000Z';
  it.each([
    ['Synced', { status: 'ready', lastSyncedAt: time }],
    ['Offline', { status: 'ready', stale: true, lastSyncedAt: time }],
    ['Offline, 2 waiting', { status: 'ready', stale: true, pending: new Set(['a', 'b']) }],
    ['Not synced', { status: 'ready', refused: 'vault_full', pending: new Set(['a']) }],
    ['Connecting', { status: 'loading' }],
  ])('shows %s and leads to the details', (label, state) => {
    Object.assign(data, { stale: false, refused: null, pending: new Set(), ...state });
    render(
      <TooltipProvider>
        <SyncStatus />
      </TooltipProvider>,
    );
    const link = screen.getByRole('link', { name: `Sync: ${label}` });
    expect(link.getAttribute('href')).toBe('/settings/sync');
  });
});

describe('findPage', () => {
  it.each([
    ['/', 'Vault'],
    ['/logins', 'Logins'],
    ['/settings', 'Account settings'],
    ['/settings/sync', 'Sync settings'],
    ['/nothing', undefined],
    ['/logins/more', undefined],
    ['/settings/nothing', undefined],
    ['/settings/sync/more', undefined],
  ])('%s shows %s', (path, title) => {
    expect(findPage(path)?.title).toBe(title);
  });
});

describe('VaultLink', () => {
  it('changes the address without asking the server, except for a new tab', () => {
    const { rerender } = render(<VaultLink href="/logins">Go</VaultLink>);
    const link = screen.getByRole('link');
    expect(fireEvent.click(link)).toBe(false);
    expect(window.location.pathname).toBe('/logins');
    rerender(<VaultLink href="/trash">Go</VaultLink>);
    link.addEventListener('click', (event) => event.preventDefault());
    window.addEventListener('click', (event) => event.preventDefault(), { once: true });
    fireEvent.click(link, { ctrlKey: true });
    expect(window.location.pathname).toBe('/logins');
  });
});
