import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TooltipProvider } from '@vaultx/ui';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CommandSearch } from './command-search';
import { ServerStatus } from './server-status';
import { SidebarNav } from './sidebar-nav';
import { ThemeMenu } from './theme-menu';

const push = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({
  usePathname: () => '/logins',
  useRouter: () => ({ push }),
}));

const show = vi.hoisted(() => vi.fn());
vi.mock('./vault/item-panel', () => ({ useItemPanel: () => ({ show }) }));
vi.mock('@/lib/vault-data', () => {
  const content = { type: 'login', title: 'Ferry', values: {}, folderId: null, tagIds: [] };
  const item = { id: 'one', trashedAt: null, content };
  const gone = { id: 'two', trashedAt: '2026-01-01', content };
  const items = new Map([item, gone].map((entry) => [entry.id, entry]));
  const data = { items, folders: new Map(), tags: new Map() };
  return { useVaultData: () => data };
});

beforeEach(() => {
  // jsdom has no layout; Radix and the palette only need these to exist.
  Element.prototype.scrollIntoView = () => undefined;
  Element.prototype.hasPointerCapture = () => false;
});
afterEach(() => {
  cleanup();
  push.mockReset();
  vi.unstubAllGlobals();
});

describe('SidebarNav', () => {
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
    expect(push).toHaveBeenCalledExactlyOnceWith('/security');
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

describe('ServerStatus', () => {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={new QueryClient()}>
      <TooltipProvider>{children}</TooltipProvider>
    </QueryClientProvider>
  );

  it.each([
    [
      'Online',
      async () =>
        Response.json({ status: 'ok', version: '1', checks: { database: 'up', redis: 'up' } }),
    ],
    [
      'Degraded',
      async () =>
        Response.json(
          { status: 'degraded', version: '1', checks: { database: 'down', redis: 'up' } },
          { status: 503 },
        ),
    ],
    [
      'Offline',
      async () => {
        throw new TypeError('Failed to fetch');
      },
    ],
  ])('shows %s', async (label, fetch) => {
    vi.stubGlobal('fetch', fetch);
    render(<ServerStatus />, { wrapper });
    expect(await screen.findByRole('status', { name: `Server: ${label}` })).toBeDefined();
  });
});
