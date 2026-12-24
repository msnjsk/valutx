import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { AdminOverview, Session } from '@vaultx/validation';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { VaultGate } from '@/components/account/vault-gate';
import { accountWith, type Call, fakeVault, refuse, stubServer, wrapper } from '@/testing';
import { Administration } from './administration';
import { AppShell } from './app-shell';
import { AccountSettings } from './settings/account-settings';

vi.mock('next/navigation', () => {
  const router = { replace: vi.fn(), push: vi.fn() };
  return { useRouter: () => router, usePathname: () => '/' };
});
const PASSWORD = 'violet anchor teaspoon glacier 9';
const NOW = '2026-12-23T10:00:00.000Z';
const user = userEvent.setup();
let session: Session;
let calls: Call[];
let routes: Parameters<typeof stubServer>[0];
const overview: AdminOverview = {
  server: { version: '9.8.7', node: '24.24.0', startedAt: NOW, time: NOW },
  database: { status: 'up', bytes: 2048 },
  redis: { status: 'down' },
  files: { count: 3, bytes: 4096, diskFreeBytes: null, diskTotalBytes: null },
  accounts: { total: 12, withTwoFactor: 5, openSessions: 7 },
  settings: {
    webOrigin: 'https://vault.test',
    registration: true,
    mail: false,
    breachCheck: false,
    vaultStorage: 'closed',
    requestsPerMinute: 120,
    vaultQuotaMb: 100,
    fileMaxMb: 50,
    fileQuotaMb: 1024,
  },
  events: [{ event: 'login.failed', count: 41 }],
  refused: null,
  lastBackup: null,
};

beforeEach(async () => {
  stubServer({});
  session = { ...(await accountWith(PASSWORD)), isAdmin: true, twoFactorEnabled: true };
  let isDeleted = false;
  routes = {
    'GET /auth/session': () => (isDeleted ? refuse(401, 'not_signed_in') : { json: session }),
    'POST /auth/logout': () => refuse(401, 'not_signed_in'),
    'GET /account/notifications': () => ({ json: { notifications: [] } }),
    'GET /admin/overview': () => ({ json: overview }),
    'GET /admin/events': () => ({
      json: {
        events: [
          {
            id: crypto.randomUUID(),
            event: 'account.deleted',
            createdAt: NOW,
            ipAddress: '192.0.2.4',
            email: null,
          },
        ],
      },
    }),
    'POST /account/delete': () => {
      isDeleted = true;
      return { status: 204 };
    },
  };
  calls = stubServer(routes, fakeVault().routes);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
async function open(page: React.ReactNode) {
  render(
    <VaultGate>
      <AppShell theme="system">{page}</AppShell>
    </VaultGate>,
    { wrapper },
  );
  await user.type(await screen.findByLabelText('Master password'), PASSWORD);
  await user.click(screen.getByRole('button', { name: 'Unlock' }));
  await screen.findByRole('button', { name: 'Lock vault' }, { timeout: 12_000 });
}
const asked = (route: string) => calls.filter((call) => call.route === route).length;

it('shows the state of the server and asks for personal data only on request', async () => {
  await open(<Administration />);
  const health = within(await screen.findByRole('region', { name: 'Health' }));
  expect(health.getByText('9.8.7, Node.js 24.24.0')).toBeTruthy();
  expect(health.getByText('Down')).toBeTruthy();
  // Unknown is not shown as zero.
  expect(health.getByText('– of –')).toBeTruthy();
  expect(health.getByText('None')).toBeTruthy();
  expect(screen.getByText('Not known while Redis is down')).toBeTruthy();
  expect(screen.getByText('41')).toBeTruthy();
  expect(asked('GET /admin/events') + asked('GET /admin/accounts')).toBe(0);
  await user.click(screen.getByRole('button', { name: 'Show events' }));
  const table = within(await screen.findByRole('table'));
  expect(table.getByText('Deleted account')).toBeTruthy();
  expect(asked('GET /admin/events')).toBe(1);
});

it('says what is missing when the server refuses', async () => {
  routes['GET /admin/overview'] = () => refuse(403, 'forbidden');
  await open(<Administration />);
  expect((await screen.findByRole('alert')).textContent).toContain('two-factor authentication');
});

it('deletes the account only after a password and a confirmation, and signs out', async () => {
  session = { ...session, twoFactorEnabled: false };
  await open(<AccountSettings />);
  await user.click(screen.getByRole('button', { name: 'Delete account' }));
  const section = within(
    screen.getByRole('heading', { name: 'Delete account' }).closest('section') as HTMLElement,
  );
  await user.type(section.getByLabelText('Current master password'), PASSWORD);
  const submit = section.getByRole('button', { name: 'Delete account' });
  expect((submit as HTMLButtonElement).disabled).toBe(true);
  expect(asked('POST /account/delete')).toBe(0);
  await user.click(section.getByRole('checkbox'));
  await user.click(submit);
  await waitFor(() => expect(asked('POST /account/delete')).toBe(1), { timeout: 12_000 });
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Lock vault' })).toBeNull());
  expect(calls.map(({ body }) => body).join('')).not.toContain(PASSWORD);
});
