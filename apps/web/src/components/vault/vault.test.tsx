import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Session } from '@vaultx/validation';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AppShell } from '@/components/app-shell';
import { VaultGate } from '@/components/account/vault-gate';
import { SecuritySettings } from '@/components/settings/security-settings';
import { NAV_ITEMS } from '@/lib/navigation';
import { accountWith, type Call, fakeVault, stubServer, wrapper } from '@/testing';
import { Folders } from './folders';
import { Generator } from './generator';
import { SectionItems } from './section-items';

vi.mock('next/navigation', () => {
  const router = { replace: vi.fn(), push: vi.fn() };
  return { useRouter: () => router, usePathname: () => '/' };
});

const section = (href: string) => {
  const found = NAV_ITEMS.find((item) => item.href === href);
  if (!found) throw new Error('No such page');
  return found;
};
const PASSWORD = 'violet anchor teaspoon glacier 9';
let session: Session;
let server: ReturnType<typeof fakeVault>;
let calls: Call[];
const user = userEvent.setup();

beforeEach(async () => {
  stubServer({});
  Element.prototype.scrollIntoView = () => undefined;
  Element.prototype.hasPointerCapture = () => false;
  session = await accountWith(PASSWORD);
  server = fakeVault();
  server.routes['GET /auth/session'] = () => ({ json: session });
  calls = stubServer(server.routes);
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
  await unlock();
}
async function unlock() {
  await user.type(await screen.findByLabelText('Master password'), PASSWORD);
  await user.click(screen.getByRole('button', { name: 'Unlock' }));
  await screen.findByRole('button', { name: 'Lock vault' }, { timeout: 12_000 });
}
const press = (name: string | RegExp) => user.click(screen.getByRole('button', { name }));
const dialog = async (name: string) => within(await screen.findByRole('dialog', { name }));

it('saves a login, shows it, keeps the old password, and forgets all when locked', async () => {
  await open(<SectionItems section={section('/logins')} />);
  await screen.findByText('No logins');
  await press('Add login');
  const form = await dialog('New login');
  await user.type(form.getByLabelText('Name'), 'Example');
  await user.type(form.getByLabelText('Username'), 'ada');
  await user.type(form.getByLabelText('Password', { selector: 'input' }), 'first-secret');
  await user.click(form.getByRole('button', { name: 'Save' }));

  const view = await dialog('Example');
  // Hidden until asked for.
  expect(view.queryByText('first-secret')).toBeNull();
  await user.click(view.getByRole('button', { name: 'Show password' }));
  expect(view.getByText('first-secret')).toBeDefined();

  await user.click(view.getByRole('button', { name: 'Edit' }));
  const edit = await dialog('Edit item');
  const field = edit.getByLabelText('Password', { selector: 'input' });
  await user.clear(field);
  await user.type(field, 'second-secret');
  await user.click(edit.getByRole('button', { name: 'Save' }));
  const [id = ''] = server.records.keys();
  server.historyRoute(id);
  const changed = await dialog('Example');
  await user.click(changed.getByRole('button', { name: 'Show password history' }));
  await user.click(await changed.findByRole('button', { name: 'Show earlier password' }));
  expect(changed.getByText('first-secret')).toBeDefined();
  await user.click(changed.getByRole('button', { name: 'Close' }));

  await press('Lock vault');
  await screen.findByLabelText('Master password');
  expect(document.body.textContent).not.toMatch(/Example|secret/);
  expect(JSON.stringify(calls)).not.toMatch(/Example|secret/);

  await unlock();
  expect(await screen.findByRole('button', { name: /Example/ })).toBeDefined();
}, 30_000);

it('moves to the trash, restores, and asks before deleting for good', async () => {
  await open(
    <>
      <SectionItems section={section('/items')} />
      <section aria-label="Trash page">
        <SectionItems section={section('/trash')} />
      </section>
    </>,
  );
  await screen.findByText('Your vault is empty');
  await user.click(screen.getByRole('button', { name: 'Add item' }));
  await user.click(await screen.findByRole('menuitem', { name: 'Secure note' }));
  const form = await dialog('New secure note');
  await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
  expect(document.activeElement).toBe(form.getByLabelText('Name'));
  await user.type(form.getByLabelText('Name'), 'Plan');
  await user.click(form.getByRole('button', { name: 'Save' }));
  const view = await dialog('Plan');
  await user.click(view.getByRole('button', { name: 'Move to trash' }));
  await user.click(await view.findByRole('button', { name: 'Restore' }));
  await user.click(await view.findByRole('button', { name: 'Move to trash' }));
  await user.click(await view.findByRole('button', { name: 'Delete for good' }));
  const confirm = await dialog('Delete this item for good?');
  await user.click(confirm.getByRole('button', { name: 'Cancel' }));
  expect([...server.records.values()][0]?.ciphertext).not.toBeNull();
  await user.click(view.getByRole('button', { name: 'Delete for good' }));
  const again = await dialog('Delete this item for good?');
  await user.click(again.getByRole('button', { name: 'Delete for good' }));
  await waitFor(() => expect([...server.records.values()][0]?.ciphertext).toBeNull());
  expect(await screen.findByText('Trash is empty')).toBeDefined();
}, 30_000);

it('creates a folder and files several items at once', async () => {
  await open(
    <>
      <Folders />
      <section aria-label="All">
        <SectionItems section={section('/logins')} />
      </section>
    </>,
  );
  await screen.findByText('No logins');
  for (const name of ['One', 'Two']) {
    await press('Add login');
    const form = await dialog('New login');
    await user.type(form.getByLabelText('Name'), name);
    await user.click(form.getByRole('button', { name: 'Save' }));
    await user.click((await dialog(name)).getByRole('button', { name: 'Close' }));
  }
  await press('New folder');
  const form = await dialog('New folder');
  await user.type(form.getByLabelText('Name'), 'Work');
  await user.click(form.getByRole('button', { name: 'Save' }));
  await screen.findByText('This folder is empty');

  const all = within(screen.getByRole('region', { name: 'All' }));
  await user.click(all.getByRole('checkbox', { name: 'Select all' }));
  await user.selectOptions(all.getByLabelText('Move to folder'), 'Work');
  await waitFor(() => {
    const work = within(screen.getByRole('region', { name: 'Work' }));
    expect(work.getAllByRole('checkbox', { name: /Select (One|Two)/ })).toHaveLength(2);
  });
}, 30_000);

it('offers no way to save on a server that is closed', async () => {
  session = { ...session, vaultStorage: 'closed' };
  await open(<SectionItems section={section('/logins')} />);
  await screen.findByText('No logins');
  expect(screen.getByText(/cannot be saved yet/)).toBeDefined();
  expect(screen.getByRole('button', { name: 'Add login' })).toHaveProperty('disabled', true);
}, 30_000);

it('generates passwords and passphrases', async () => {
  await open(<Generator />);
  const values = () =>
    within(screen.getByRole('list', { name: 'Generated' }))
      .getAllByRole('status')
      .map(({ textContent }) => textContent ?? '');
  const first = values().find((text) => text.length === 20);
  expect(first).toBeDefined();
  await press('Generate again');
  expect(values()).not.toContain(first);
  for (const name of [/Capital/, /Small/, /Digits/, /Symbols/]) {
    await user.click(screen.getByRole('checkbox', { name }));
  }
  expect(screen.getByText('Choose at least one kind of character.')).toBeDefined();
  await press('Passphrase');
  await waitFor(() =>
    expect(values().some((text) => /^([a-z]+-){5}[a-z]+$/.test(text))).toBe(true),
  );
}, 30_000);

it('saves how long the trash and the clipboard keep things', async () => {
  server.routes['PATCH /account/settings'] = (body) => {
    session = { ...session, ...(JSON.parse(body) as Partial<Session>) };
    return { status: 204 };
  };
  await open(<SecuritySettings />);
  await user.selectOptions(screen.getByLabelText('Delete after'), '7 days');
  await waitFor(() => expect(screen.getByLabelText('Delete after')).toHaveProperty('value', '7'));
  await user.selectOptions(screen.getByLabelText('Keep'), 'None');
  await waitFor(() => expect(screen.getByLabelText('Keep')).toHaveProperty('value', '0'));
  await user.selectOptions(screen.getByLabelText('Clear after'), '15 seconds');
  await waitFor(() => expect(session.clipboardClearSeconds).toBe(15));
  expect(session).toMatchObject({ trashRetentionDays: 7, passwordHistoryLimit: 0 });
}, 30_000);
