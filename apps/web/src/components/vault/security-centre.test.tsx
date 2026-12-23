import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { breachFingerprint } from '@vaultx/crypto';
import type { Session } from '@vaultx/validation';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AppShell } from '@/components/app-shell';
import { VaultGate } from '@/components/account/vault-gate';
import { openVault, passwordKeys } from '@/lib/keys';
import { emptyDraft } from '@/lib/items';
import { VaultStore } from '@/lib/vault-store';
import { accountWith, type Call, fakeVault, refuse, stubServer, wrapper } from '@/testing';
import { Dashboard } from './dashboard';
import { SecurityCentre } from './security-centre';

vi.mock('next/navigation', () => {
  const router = { replace: vi.fn(), push: vi.fn() };
  return { useRouter: () => router, usePathname: () => '/security' };
});

const MASTER = 'violet anchor teaspoon glacier 9';
const [WEAK, GOOD, SHARED] = ['sunshine1', 'q7Vw!x2LpR9#sT', 'mK4$zu8WnE6&hB'];
let session: Session;
let server: ReturnType<typeof fakeVault>;
let calls: Call[];
const user = userEvent.setup();

beforeEach(async () => {
  Element.prototype.scrollIntoView = () => undefined;
  Element.prototype.hasPointerCapture = () => false;
  stubServer({});
  session = await accountWith(MASTER);
  server = fakeVault();
  server.routes['GET /auth/session'] = () => ({ json: session });
  server.routes['PATCH /account/settings'] = (body) => {
    session = { ...session, ...(JSON.parse(body) as Partial<Session>) };
    return { status: 204 };
  };
  calls = stubServer(server.routes);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** Fills the vault as another device would. */
async function fill(logins: [string, string][]) {
  const { wrappingKey } = await passwordKeys(MASTER, session);
  const store = new VaultStore(await openVault(session, wrappingKey), 1);
  await store.load();
  await store.save(
    logins.map(([title, password]) => ({
      op: 'put-item' as const,
      id: crypto.randomUUID(),
      content: { ...emptyDraft('login'), title, values: { username: title, password } },
    })),
  );
  calls.length = 0;
}
async function open(page: React.ReactNode) {
  render(
    <VaultGate>
      <AppShell theme="system">{page}</AppShell>
    </VaultGate>,
    { wrapper },
  );
  await user.type(await screen.findByLabelText('Master password'), MASTER);
  await user.click(screen.getByRole('button', { name: 'Unlock' }));
  await screen.findByRole('button', { name: 'Lock vault' }, { timeout: 5000 });
}
const figure = (label: string) =>
  screen.getByText(label, { selector: 'dt' }).parentElement?.querySelector('dd')?.textContent;
const press = async (name: string) => user.click(await screen.findByRole('button', { name }));

it('reports problems, opens the item, and forgets all when locked', async () => {
  await fill([
    ['Alpha', WEAK],
    ['Beta', GOOD],
    ['Gamma', SHARED],
    ['Delta', SHARED],
  ]);
  await open(<SecurityCentre />);
  const weak = within(await screen.findByRole('region', { name: 'Weak passwords (1)' }));
  expect(['Passwords', 'Strong', 'Weak', 'Reused', 'Old'].map(figure)).toEqual([
    '4',
    '3',
    '1',
    '2',
    '0',
  ]);
  expect(figure('Security score')).toBe('45');
  // Not checked is not the same as none.
  expect(figure('Compromised')).toBe('–');
  const reused = within(screen.getByRole('region', { name: 'Reused passwords (2)' }));
  expect(reused.getAllByRole('button')).toHaveLength(2);

  await user.click(weak.getByRole('button', { name: /Alpha/ }));
  const view = within(await screen.findByRole('dialog', { name: 'Alpha' }));
  expect(view.getByText(/easy to guess/)).toBeDefined();
  await user.click(view.getByRole('button', { name: 'Close' }));

  await press('Lock vault');
  await screen.findByLabelText('Master password');
  expect(document.body.textContent).not.toMatch(/Alpha|Beta|Reused/);
}, 30_000);

it('asks about leaks only after consent and a click, and shows the result', async () => {
  await fill([
    ['Alpha', GOOD],
    ['Beta', SHARED],
  ]);
  const { suffix } = await breachFingerprint(GOOD);
  server.routes['POST /breaches/ranges'] = (body) => ({
    json: {
      ranges: (JSON.parse(body) as { prefixes: string[] }).prefixes.map((prefix) => ({
        prefix,
        entries: [`${suffix}:5`],
      })),
    },
  });
  await open(<SecurityCentre />);
  const asked = () => calls.filter(({ route }) => route.includes('breaches'));
  await press('Turn on');
  await screen.findByRole('button', { name: 'Check now' });
  expect(asked()).toHaveLength(0);
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Check now' })).toHaveProperty('disabled', false),
  );
  await press('Check now');
  const list = await screen.findByRole('region', { name: 'Compromised passwords (1)' });
  expect(within(list).getByRole('button', { name: /Alpha/ })).toBeDefined();
  expect(figure('Compromised')).toBe('1');
  expect(asked()).toHaveLength(1);
  const sent = JSON.stringify(calls);
  for (const secret of [GOOD, SHARED, suffix, 'Alpha']) expect(sent).not.toContain(secret);

  server.routes['POST /breaches/ranges'] = () => refuse(503, 'breach_check_unavailable');
  await press('Check again');
  expect((await screen.findByRole('alert')).textContent).toMatch(/cannot be reached/);
}, 30_000);

it('says so if the server does not offer the leak check', async () => {
  session = { ...session, breachCheckAvailable: false };
  await open(<SecurityCentre />);
  expect(await screen.findByText(/does not offer the check/)).toBeDefined();
  expect(screen.queryByRole('button', { name: 'Turn on' })).toBeNull();
  expect(await screen.findByText('No passwords to check yet')).toBeDefined();
}, 30_000);

it('shows the most important figures on the dashboard', async () => {
  await fill([['Alpha', WEAK]]);
  await open(<Dashboard />);
  const link = await screen.findByRole('link', { name: /Weak passwords: 1/ });
  expect(link.getAttribute('href')).toBe('/security#weak');
  expect([figure('Saved items'), figure('Security score')]).toEqual(['1', '0']);
}, 30_000);
