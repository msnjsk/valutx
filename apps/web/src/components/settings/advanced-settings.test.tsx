import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { contactFingerprint, createContactKeys, type VaultKey } from '@vaultx/crypto';
import {
  addContactRequestSchema,
  type Emergency,
  type Notification,
  type Session,
} from '@vaultx/validation';
import { openVault, passwordKeys, toText } from '@vaultx/vault-client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { VaultGate } from '@/components/account/vault-gate';
import { AppShell } from '@/components/app-shell';
import { accountWith, type Call, fakeFiles, fakeVault, stubServer, wrapper } from '@/testing';
import { EmergencySettings } from './emergency-settings';
import { ExportSettings } from './export-settings';
import { ImportSettings } from './import-settings';
import { NotificationSettings } from './notification-settings';

vi.mock('next/navigation', () => {
  const router = { replace: vi.fn(), push: vi.fn() };
  return { useRouter: () => router, usePathname: () => '/' };
});
const PASSWORD = 'violet anchor teaspoon glacier 9';
const user = userEvent.setup();
let session: Session;
let vault: ReturnType<typeof fakeVault>;
let routes: Parameters<typeof stubServer>[0];
let calls: Call[];
let notifications: Notification[];
let saved: Blob[];

beforeEach(async () => {
  stubServer({});
  Element.prototype.scrollIntoView = () => undefined;
  Element.prototype.hasPointerCapture = () => false;
  saved = [];
  URL.createObjectURL = (blob) => `blob:${saved.push(blob as Blob)}`;
  URL.revokeObjectURL = () => undefined;
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
  session = await accountWith(PASSWORD);
  vault = fakeVault();
  notifications = [];
  routes = {
    'GET /auth/session': () => ({ json: session }),
    'GET /account/notifications': () => ({ json: { notifications } }),
    'POST /account/notifications/read': () => {
      notifications = notifications.map((entry) => ({ ...entry, read: true }));
      return { status: 204 };
    },
  };
  calls = stubServer(routes, vault.routes, fakeFiles().routes);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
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
const press = (name: string | RegExp) => user.click(screen.getByRole('button', { name }));
const itemCount = () => [...vault.records.values()].filter(({ kind }) => kind === 'item').length;
const chooseCsv = (text: string) =>
  user.upload(screen.getByLabelText('Choose a CSV file', { selector: 'input' }), [
    new File([text], 'export.csv', { type: 'text/csv' }),
  ]);

it('shows what is in a CSV file without passwords, imports it, and backs it up', async () => {
  await open(
    <>
      <ImportSettings />
      <ExportSettings />
    </>,
  );
  const csv = 'name,url,username,password\nMail,https://a.test,ada,s3cret-a\nShop,,bob,s3cret-b';
  await chooseCsv(csv);
  const table = await screen.findByRole('table');
  expect(within(table).getByText('Mail')).toBeTruthy();
  expect(document.body.textContent).not.toContain('s3cret');
  expect(itemCount()).toBe(0);
  await press('Import 2 items');
  expect(await screen.findByText(/2 items imported. Now delete “export.csv”/)).toBeTruthy();
  expect(itemCount()).toBe(2);
  expect(calls.map(({ body }) => body).join()).not.toMatch(/s3cret|Mail/);

  await chooseCsv(csv);
  await screen.findByRole('button', { name: 'Import 0 items' });
  await press('Cancel');

  // A backup needs the master password of the open vault.
  const backupPassword = 'basket orbit mellow tunnel 44';
  await user.type(screen.getByLabelText('Password for the backup'), backupPassword);
  await user.type(screen.getByLabelText(/^Repeat/), backupPassword);
  await user.type(screen.getByLabelText('Current master password'), 'wrong');
  await press('Create backup');
  expect(await screen.findByText('The password is wrong.')).toBeTruthy();
  expect(saved).toEqual([]);
  await user.clear(screen.getByLabelText('Current master password'));
  await user.type(screen.getByLabelText('Current master password'), PASSWORD);
  await press('Create backup');
  await waitFor(() => expect(saved).toHaveLength(1), { timeout: 20_000 });

  // Into a vault that has one of the two.
  const [file] = saved;
  if (!file) throw new Error('No backup');
  await user.upload(
    screen.getByLabelText('Choose a backup', { selector: 'input' }),
    new File([file], 'my.vaultx'),
  );
  await user.type(await screen.findByLabelText('Password of the backup'), backupPassword);
  await press('Open backup');
  const present = await screen.findByText('Already in the vault', {}, { timeout: 20_000 });
  expect(present.nextElementSibling?.textContent).toBe('2');
});

it('names a contact only after the code was compared and the password was proven', async () => {
  const contact = await accountWith(PASSWORD);
  const { wrappingKey } = await passwordKeys(PASSWORD, contact);
  const contactKey: VaultKey = await openVault(contact, wrappingKey);
  const { publicKey } = await createContactKeys(contactKey, contact.user.id);
  const data: Emergency = { ownKey: null, contacts: [], owners: [] };
  routes['GET /emergency'] = () => ({ json: data });
  routes['POST /emergency/contacts/find'] = () => ({
    json: { userId: contact.user.id, publicKey: toText(publicKey) },
  });
  routes['POST /emergency/contacts'] = (body) => {
    const input = addContactRequestSchema.parse(JSON.parse(body));
    data.contacts.push({
      id: input.id,
      contact: input.contact,
      keyVersion: 1,
      waitingDays: input.waitingDays,
      createdAt: new Date().toISOString(),
      request: null,
    });
    return { status: 204 };
  };
  await open(<EmergencySettings />);
  await user.click(await screen.findByRole('button', { name: 'Name a contact' }));
  await user.type(screen.getByLabelText('Email address of the contact'), 'eve@test.invalid');
  await press('Continue');
  const code = await screen.findByLabelText('Contact code');
  const groups = (await contactFingerprint(contact.user.id, publicKey)).split('-');
  expect(code.textContent).toBe(groups.join(''));
  const submit = screen.getByRole<HTMLButtonElement>('button', { name: 'Name this contact' });
  expect(submit.disabled).toBe(true);
  await user.click(screen.getByLabelText(/I heard the code/));
  expect(submit.disabled).toBe(false);
  const form = within(submit.closest('form') as HTMLElement);
  await user.type(form.getByLabelText('Current master password'), 'wrong');
  await user.click(submit);
  expect(await screen.findByText('The password is wrong.')).toBeTruthy();
  expect(data.contacts).toEqual([]);
  await user.clear(form.getByLabelText('Current master password'));
  await user.type(form.getByLabelText('Current master password'), PASSWORD);
  await user.click(submit);
  expect(await screen.findByRole('button', { name: 'Remove eve@test.invalid' })).toBeTruthy();
  expect(data.contacts[0]).toMatchObject({ waitingDays: 7 });
});

it('offers to refuse first while a request waits, and shows no code for a false key', async () => {
  const own = await openVault(session, (await passwordKeys(PASSWORD, session)).wrappingKey);
  const mine = await createContactKeys(own, session.user.id);
  const other = await createContactKeys(own, session.user.id);
  const now = new Date().toISOString();
  const request = { status: 'waiting', requestedAt: now, availableAt: now } as const;
  const id = crypto.randomUUID();
  const entry = { id, contact: 'AQE', keyVersion: 1, waitingDays: 7, createdAt: now, request };
  const data = {
    ownKey: {
      publicKey: toText(other.publicKey),
      sealedPrivateKey: toText(mine.sealedPrivateKey),
    },
    contacts: [entry],
    owners: [],
  };
  routes['GET /emergency'] = () => ({ json: data });
  let answer = '';
  routes[`POST /emergency/contacts/${id}/answer`] = (body) => {
    answer = body;
    return { status: 204 };
  };
  await open(<EmergencySettings />);
  expect(await screen.findByText(/a contact key that is not yours/)).toBeTruthy();
  expect(screen.queryByLabelText('Contact code')).toBeNull();
  await press('Refuse');
  await waitFor(() => expect(JSON.parse(answer)).toEqual({ allow: false }));
});

it('marks new notifications as read when the list opens', async () => {
  const createdAt = new Date().toISOString();
  notifications = [
    { id: crypto.randomUUID(), type: 'share.opened', createdAt, read: false },
    { id: crypto.randomUUID(), type: 'from.a.newer.server', createdAt, read: true },
  ];
  let settings = '';
  routes['PATCH /account/settings'] = (body) => {
    settings = body;
    return { status: 204 };
  };
  await open(<NotificationSettings />);
  await user.click(screen.getByLabelText(/Send a mail when a link/));
  await waitFor(() => expect(JSON.parse(settings)).toEqual({ shareMailEnabled: false }));
  await user.click(await screen.findByRole('button', { name: 'Notifications: 1 new' }));
  const menu = within(await screen.findByRole('menu'));
  expect(menu.getByText('A link you shared was opened.')).toBeTruthy();
  expect(menu.getByText('Something happened in your account.')).toBeTruthy();
  await waitFor(() => expect(notifications.every(({ read }) => read)).toBe(true));
});
