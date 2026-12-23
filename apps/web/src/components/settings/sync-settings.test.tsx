import 'fake-indexeddb/auto';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Session } from '@vaultx/validation';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { VaultGate } from '@/components/account/vault-gate';
import { AppShell } from '@/components/app-shell';
import { emptyDraft, patchItem } from '@/lib/items';
import { openVault, passwordKeys } from '@/lib/keys';
import { countPending, deleteCopy, openCopy, writeSeen } from '@/lib/offline-copy';
import { VaultStore } from '@/lib/vault-store';
import { accountWith, type Call, fakeVault, refuse, stubServer, wrapper } from '@/testing';
import { SyncSettings } from './sync-settings';

vi.mock('next/navigation', () => {
  const router = { replace: vi.fn(), push: vi.fn() };
  return { useRouter: () => router, usePathname: () => '/settings/sync' };
});

const PASSWORD = 'violet anchor teaspoon glacier 9';
let session: Session;
let server: ReturnType<typeof fakeVault>;
let calls: Call[];
let other: VaultStore;
const id = crypto.randomUUID();
const user = userEvent.setup();

beforeEach(async () => {
  stubServer({});
  Element.prototype.scrollIntoView = () => undefined;
  Element.prototype.hasPointerCapture = () => false;
  session = await accountWith(PASSWORD);
  server = fakeVault();
  server.routes['GET /auth/session'] = () => ({ json: session });
  server.routes['POST /auth/logout'] = () => ({ status: 204 });
  calls = stubServer(server.routes);
  const { wrappingKey } = await passwordKeys(PASSWORD, session);
  other = new VaultStore(await openVault(session, wrappingKey), 1);
  const content = { ...emptyDraft('login'), title: 'Example', values: { password: 'first' } };
  await other.save([{ op: 'put-item', id, content }]);
});
afterEach(async () => {
  cleanup();
  await deleteCopy(session.vault.id);
  vi.unstubAllGlobals();
});

let routes: typeof server.routes;
function goOffline() {
  routes = { ...server.routes };
  for (const route of Object.keys(routes)) {
    server.routes[route] = () => {
      throw new TypeError('Failed to fetch');
    };
  }
}
const goOnline = () => Object.assign(server.routes, routes);
const start = () =>
  render(
    <VaultGate>
      <AppShell theme="system">
        <SyncSettings />
      </AppShell>
    </VaultGate>,
    { wrapper },
  );
async function unlock() {
  await user.type(await screen.findByLabelText('Master password'), PASSWORD);
  await user.click(screen.getByRole('button', { name: 'Unlock' }));
  await screen.findByRole('button', { name: 'Lock vault' }, { timeout: 5000 });
}
const press = async (name: string | RegExp) =>
  user.click(await screen.findByRole('button', { name }));
async function turnOn() {
  start();
  await unlock();
  await press('Turn on offline use');
  await screen.findByRole('heading', { name: 'This device works offline' });
  // Without a service worker, as here, the page must not promise more than it can do.
  await screen.findByText(/only while this tab stays open/);
}
async function addItem(title: string) {
  await press('Add item');
  await user.click(await screen.findByRole('menuitem', { name: 'Secure note' }));
  const form = within(await screen.findByRole('dialog', { name: 'New secure note' }));
  await user.type(form.getByLabelText('Name'), title);
  await user.click(form.getByRole('button', { name: 'Save' }));
  const view = within(await screen.findByRole('dialog', { name: title }));
  await user.click(view.getByRole('button', { name: 'Close' }));
}

it('keeps nothing on the device until the user asks for it', async () => {
  start();
  await unlock();
  await screen.findByRole('heading', { name: 'Offline use is off on this device' });
  expect(await openCopy(session.vault.id)).toBeUndefined();
});

it('unlocks after a restart without the server, saves, and sends it later', async () => {
  await turnOn();
  cleanup();
  goOffline();
  start();
  await unlock();
  await screen.findByRole('heading', { name: 'The server cannot be reached' });
  await addItem('Made offline');
  await screen.findByText(/1 change on this device is not on the server yet/);

  goOnline();
  await press('Sync now');
  await screen.findByText(/No change is waiting/);
  await other.load();
  expect([...other.snapshot().items.values()].map(({ content }) => content.title)).toEqual([
    'Example',
    'Made offline',
  ]);
});

it('does not open the copy with a wrong password', async () => {
  await turnOn();
  cleanup();
  goOffline();
  start();
  await user.type(await screen.findByLabelText('Master password'), 'something else');
  await user.click(screen.getByRole('button', { name: 'Unlock' }));
  await screen.findByText('The password is wrong.', undefined, { timeout: 5000 });
});

it('a revoked device loses the copy at its next contact', async () => {
  await turnOn();
  cleanup();
  server.routes['GET /auth/session'] = () => refuse(401, 'not_signed_in');
  start();
  await waitFor(async () =>
    expect(await (await openCopy(session.vault.id))?.records()).toEqual([]),
  );
  cleanup();
  goOffline();
  start();
  await screen.findByRole('heading', { name: 'The server cannot be reached' });
  expect(screen.queryByLabelText('Master password')).toBeNull();
});

it('asks before signing out would lose changes, and tells the server later', async () => {
  await turnOn();
  goOffline();
  await press('Sync now');
  await screen.findByRole('heading', { name: 'The server cannot be reached' });
  await addItem('Unsent');
  await press('Account');
  await user.click(await screen.findByRole('menuitem', { name: 'Sign out' }));
  const dialog = within(await screen.findByRole('dialog', { name: /lose changes/ }));
  expect(await countPending(session.vault.id)).toBe(1);
  await user.click(dialog.getByRole('button', { name: 'Sign out and delete' }));
  await screen.findByRole('heading', { name: 'The server cannot be reached' });
  await waitFor(async () => expect(await openCopy(session.vault.id)).toBeUndefined());

  goOnline();
  calls.length = 0;
  await press('Try again');
  await waitFor(() =>
    expect(calls.map(({ route }) => route).slice(0, 2)).toEqual([
      'POST /auth/logout',
      'GET /auth/session',
    ]),
  );
});

it('shows a conflict, and keeps the version that the user chooses', async () => {
  await turnOn();
  // Both devices start from the same version.
  await other.load();
  const base = other.snapshot().items.get(id);
  if (!base) throw new Error('No item');
  goOffline();
  await press('Sync now');
  await screen.findByRole('heading', { name: 'The server cannot be reached' });
  await user.keyboard('{Control>}k{/Control}');
  await user.type(await screen.findByRole('combobox'), 'example{Enter}');
  const view = within(await screen.findByRole('dialog', { name: 'Example' }));
  await user.click(view.getByRole('button', { name: 'Edit' }));
  const form = within(await screen.findByRole('dialog', { name: 'Edit item' }));
  await user.type(form.getByLabelText('Name'), ' mine');
  await user.click(form.getByRole('button', { name: 'Save' }));
  const saved = within(await screen.findByRole('dialog', { name: 'Example mine' }));
  await user.click(saved.getByRole('button', { name: 'Close' }));

  goOnline();
  await other.save([patchItem(base, { title: 'Example theirs' })]);
  await press('Sync now');
  await screen.findByRole('heading', { name: 'Changed in two places' });
  await screen.findByText('“Example mine” was changed in two places. Both versions are kept.');
  await press('Keep offline version');
  await waitFor(() =>
    expect(screen.queryByRole('heading', { name: 'Changed in two places' })).toBeNull(),
  );
  await waitFor(async () => {
    await other.load();
    expect(other.snapshot().items.get(id)?.content.title).toBe('Example mine');
  });
  expect(other.snapshot().items.get(id)?.content.conflictOf).toBeUndefined();
});

it('refuses a vault key that was replaced before', async () => {
  await writeSeen(session.vault.id, { keyVersion: 2, revision: 5 });
  start();
  await user.type(await screen.findByLabelText('Master password'), PASSWORD);
  await user.click(screen.getByRole('button', { name: 'Unlock' }));
  await screen.findByText(/older key for this vault/, undefined, { timeout: 5000 });
});
