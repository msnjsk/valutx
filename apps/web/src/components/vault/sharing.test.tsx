import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { type CreateShare, createShareRequestSchema, type OwnShare } from '@vaultx/validation';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { VaultGate } from '@/components/account/vault-gate';
import { AppShell } from '@/components/app-shell';
import { ReceivedShare } from '@/components/received-share';
import { NAV_ITEMS } from '@/lib/navigation';
import {
  accountWith,
  type Call,
  fakeFiles,
  fakeVault,
  refuse,
  stubServer,
  wrapper,
} from '@/testing';
import { SectionItems } from './section-items';
import { Shares } from './shares';

vi.mock('next/navigation', () => {
  const router = { replace: vi.fn(), push: vi.fn() };
  return { useRouter: () => router, usePathname: () => '/' };
});
const PASSWORD = 'violet anchor teaspoon glacier 9';
const user = userEvent.setup();
let calls: Call[];
let files: ReturnType<typeof fakeFiles>;
let routes: Parameters<typeof stubServer>[0];
let shares: { input: CreateShare; status: OwnShare['status'] }[];
let saved: Blob[];

beforeEach(async () => {
  stubServer({});
  Element.prototype.scrollIntoView = () => undefined;
  Element.prototype.hasPointerCapture = () => false;
  saved = [];
  URL.createObjectURL = (blob) => `blob:${saved.push(blob as Blob)}`;
  URL.revokeObjectURL = () => undefined;
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
  const session = await accountWith(PASSWORD);
  const vault = fakeVault();
  files = fakeFiles();
  shares = [];
  routes = {
    'GET /auth/session': () => ({ json: session }),
    'GET /account/notifications': () => ({ json: { notifications: [] } }),
    'POST /shares': (body) => {
      const input = createShareRequestSchema.parse(JSON.parse(body));
      shares.push({ input, status: 'active' });
      routes[`DELETE /shares/${input.id}`] = () => {
        shares = shares.map((share) => ({ ...share, status: 'revoked' }));
        return { status: 204 };
      };
      return { status: 204 };
    },
    'GET /shares': () => ({
      json: {
        shares: shares.map(({ input, status }) => ({
          id: input.id,
          info: input.info,
          keyVersion: 1,
          createdAt: new Date().toISOString(),
          expiresAt: null,
          oneTime: input.oneTime,
          hasPassword: input.password !== null,
          status,
          accesses: [{ at: new Date().toISOString(), granted: false, network: '203.0.113.0/24' }],
        })),
      },
    }),
  };
  calls = stubServer(routes, vault.routes, files.routes);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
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
const logins = () => {
  const found = NAV_ITEMS.find((item) => item.href === '/logins');
  if (!found) throw new Error('No such page');
  return <SectionItems section={found} />;
};
const dialog = async (name: string) => within(await screen.findByRole('dialog', { name }));
async function addLogin() {
  await user.click(await screen.findByRole('button', { name: 'Add login' }));
  const form = await dialog('New login');
  await user.type(form.getByLabelText('Name'), 'Mail');
  await user.type(form.getByLabelText('Password', { selector: 'input' }), 'very secret');
  await user.click(form.getByRole('button', { name: 'Save' }));
  await dialog('Mail');
}

it('adds, downloads and deletes a file, and lists the shared link that it created', async () => {
  await open(
    <>
      {logins()}
      <Shares />
    </>,
  );
  await addLogin();
  await user.click(await screen.findByRole('button', { name: 'Add files' }));
  await user.upload(screen.getByLabelText('Choose files'), new File(['hello'], 'letter.txt'));
  await user.click(await screen.findByRole('button', { name: 'Download letter.txt' }));
  await waitFor(() => expect(saved).toHaveLength(1));
  expect(saved[0]?.type).toBe('application/octet-stream');
  expect(await saved[0]?.text()).toBe('hello');
  await user.click(screen.getByRole('button', { name: 'Delete letter.txt' }));
  expect(files.entries.size).toBe(1);
  await user.click(await screen.findByRole('button', { name: 'Delete file' }));
  await waitFor(() => expect(files.entries.size).toBe(0));

  await user.click(await screen.findByRole('button', { name: 'Share' }));
  const form = await dialog('Share a copy');
  expect(form.queryByText(/one-time codes/)).toBeNull();
  await user.click(form.getByRole('button', { name: 'Create link' }));
  const link = (await form.findByLabelText<HTMLInputElement>('Link')).value;
  expect(shares[0]?.input).toMatchObject({ oneTime: true, hours: 24, password: null });
  const secret = link.split('.').at(-1) ?? '';
  expect(secret).toHaveLength(43);
  expect(calls.map(({ route, body }) => route + body).join()).not.toContain(secret);
  await user.click(form.getByRole('button', { name: 'Done' }));
  // Shown once: the dialog starts again with a new form.
  await waitFor(() => expect(screen.queryByDisplayValue(link)).toBeNull());
  await user.keyboard('{Escape}');

  await user.click(await screen.findByRole('button', { name: 'Revoke the link for Mail' }));
  await user.click(await screen.findByRole('button', { name: 'Revoke link' }));
  expect(await screen.findByText('Revoked')).toBeTruthy();
  expect(screen.getByText(/Wrong password .* from 203\.0\.113\.0/)).toBeTruthy();
});

it('opens a link only after a click, and takes its key out of the address at once', async () => {
  const { createShare } = await import('@/lib/shares');
  const { createAccountKeys } = await import('@vaultx/vault-client');
  const id = { userId: crypto.randomUUID(), vaultId: crypto.randomUUID(), keyVersion: 1 };
  const { vaultKey } = await createAccountKeys('any password', id);
  const item = {
    title: 'Router',
    values: { password: 'very secret' },
    notes: '',
    customFields: [],
  };
  const options = { oneTime: true, hours: 1, password: 'meadow' } as const;
  const url = new URL(await createShare(vaultKey, [{ type: 'login', ...item }], options));
  const input = shares[0]?.input;
  if (!input?.password) throw new Error('No share');
  const { salt, authenticationKey } = input.password;
  let opened = 0;
  routes[`POST /shares/${input.id}/look`] = () => ({
    json: { passwordSalt: salt, oneTime: true, expiresAt: null },
  });
  routes[`POST /shares/${input.id}/open`] = (body) => {
    if (!body.includes(authenticationKey)) return refuse(403, 'share_password_wrong');
    opened += 1;
    return { json: { payload: input.payload } };
  };
  window.history.replaceState(null, '', `/s${url.hash}`);
  render(<ReceivedShare />, { wrapper });
  const field = await screen.findByLabelText('Password for this link');
  expect(window.location.href).not.toContain('#');
  expect(opened).toBe(0);
  await user.type(field, 'wrong');
  await user.click(screen.getByRole('button', { name: 'Open' }));
  expect(await screen.findByText('The password for this link is wrong.')).toBeTruthy();
  await user.clear(field);
  await user.type(field, 'meadow');
  await user.click(screen.getByRole('button', { name: 'Open' }));
  expect(await screen.findByRole('heading', { name: /Router/ })).toBeTruthy();
  expect(opened).toBe(1);
  // Hidden until it is asked for.
  expect(document.body.textContent).not.toContain('very secret');
  await user.click(screen.getByRole('button', { name: 'Show password' }));
  expect(document.body.textContent).toContain('very secret');
});

it('says so when a link is used up or not complete', async () => {
  window.history.replaceState(null, '', '/s#broken');
  render(<ReceivedShare />, { wrapper });
  expect(await screen.findByText(/This link is not complete/)).toBeTruthy();
  expect(calls.filter(({ route }) => route.includes('/shares'))).toEqual([]);
});
