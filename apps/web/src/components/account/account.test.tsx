import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Session } from '@vaultx/validation';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useVault } from '@/lib/vault';
import { accountWith, refuse, stubServer, wrapper } from '@/testing';
import { LoginForm } from './login-form';
import { RecoverFlow } from './recover-flow';
import { RegisterFlow } from './register-flow';
import { VaultGate } from './vault-gate';

const replace = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => {
  const router = { replace, push: vi.fn() };
  return { useRouter: () => router };
});

const PASSWORD = 'violet anchor teaspoon glacier 9';
let session: Session;

beforeEach(async () => {
  stubServer({});
  session = await accountWith(PASSWORD);
});
afterEach(() => {
  cleanup();
  replace.mockReset();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.location.hash = '';
});

const type = (label: string, text: string) =>
  userEvent.type(screen.getByLabelText(label, { selector: 'input' }), text);
const press = (name: string) => userEvent.click(screen.getByRole('button', { name }));

function State() {
  const { state } = useVault();
  return <output data-testid="state">{state.status}</output>;
}
const status = () => screen.getByTestId('state').textContent;

describe('sign-in', () => {
  const parameters = () => ({ json: { kdf: session.kdf, kdfSalt: session.kdfSalt } });

  it('asks for the code only when needed, and never sends the password', async () => {
    const calls = stubServer({
      'GET /auth/session': () => refuse(401, 'not_signed_in'),
      'POST /auth/parameters': parameters,
      'POST /auth/login': (body) =>
        body.includes('123456') ? { json: session } : refuse(401, 'second_factor_required'),
    });
    render(
      <>
        <LoginForm />
        <State />
      </>,
      { wrapper },
    );
    await type('Email address', 'ada@test.invalid');
    await type('Master password', PASSWORD);
    await press('Sign in');
    await screen.findByRole('heading', { name: 'Enter your code' }, { timeout: 12_000 });
    await type('Code', '123456');
    await press('Sign in');
    await waitFor(() => expect(status()).toBe('unlocked'));
    expect(replace).toHaveBeenCalledWith('/');

    const sent = calls.map(({ body }) => body).join('');
    for (const word of PASSWORD.split(' ').slice(0, 4)) expect(sent).not.toContain(word);
    expect(JSON.stringify([{ ...localStorage }, { ...sessionStorage }])).toBe('[{},{}]');
  });

  it('sends nothing derived from the password if the server asks for weak settings', async () => {
    const weak = { ...session.kdf, memoryKiB: 8 };
    const calls = stubServer({
      'GET /auth/session': () => refuse(401, 'not_signed_in'),
      'POST /auth/parameters': () => ({ json: { kdf: weak, kdfSalt: session.kdfSalt } }),
    });
    render(<LoginForm />, { wrapper });
    await type('Email address', 'ada@test.invalid');
    await type('Master password', PASSWORD);
    await press('Sign in');
    expect((await screen.findByRole('alert')).textContent).toMatch(/weak or unknown/);
    expect(calls.map(({ route }) => route)).not.toContain('POST /auth/login');
  });
});

describe('the gate of the vault', () => {
  const gate = () =>
    render(
      <>
        <VaultGate>
          <p>Inside</p>
        </VaultGate>
        <State />
      </>,
      { wrapper },
    );

  it('sends visitors without a session to the sign-in page', async () => {
    stubServer({ 'GET /auth/session': () => refuse(401, 'not_signed_in') });
    gate();
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/login'));
    expect(screen.queryByText('Inside')).toBeNull();
  });

  it('is locked after a reload, opens with the right password only, and locks when idle', async () => {
    stubServer({ 'GET /auth/session': () => ({ json: session }) });
    gate();
    await screen.findByRole('heading', { name: 'Vault is locked' });
    expect(screen.queryByText('Inside')).toBeNull();
    await type('Master password', 'wrong');
    await press('Unlock');
    expect((await screen.findByRole('alert')).textContent).toBe('The password is wrong.');

    await userEvent.clear(screen.getByLabelText('Master password', { selector: 'input' }));
    await type('Master password', PASSWORD);
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    act(() => screen.getByRole('button', { name: 'Unlock' }).click());
    await screen.findByText('Inside');

    act(() => vi.advanceTimersByTime(299_000));
    expect(status()).toBe('unlocked');
    act(() => void document.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true })));
    act(() => vi.advanceTimersByTime(299_000));
    expect(status()).toBe('unlocked');
    act(() => vi.advanceTimersByTime(2_000));
    expect(status()).toBe('locked');
    expect(screen.queryByText('Inside')).toBeNull();
  });

  it('locks when the first key press comes after the computer slept', async () => {
    stubServer({ 'GET /auth/session': () => ({ json: session }) });
    gate();
    await screen.findByRole('heading', { name: 'Vault is locked' });
    await type('Master password', PASSWORD);
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    act(() => screen.getByRole('button', { name: 'Unlock' }).click());
    await screen.findByText('Inside');
    // The clock moves on, but no timer has run.
    vi.setSystemTime(Date.now() + 3_600_000);
    act(() => void document.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true })));
    expect(status()).toBe('locked');
  });
});

describe('registration', () => {
  it('takes the token out of the address and needs a strong password and a confirmation', async () => {
    const token = 'a'.repeat(43);
    window.location.hash = `#token=${token}`;
    const calls = stubServer({
      'GET /auth/session': () => refuse(401, 'not_signed_in'),
      'POST /auth/register/check': () => ({ json: { email: 'ada@test.invalid' } }),
      'POST /auth/register/finish': (body) => {
        const { userId, vaultId, credentials } = JSON.parse(body) as {
          userId: string;
          vaultId: string;
          credentials: Pick<Session, 'kdf' | 'kdfSalt'> & { wrappedVaultKey: string };
        };
        const { kdf, kdfSalt, wrappedVaultKey } = credentials;
        const user = { ...session.user, id: userId };
        const vault = { id: vaultId, keyVersion: 1, wrappedVaultKey };
        return { status: 201, json: { ...session, user, vault, kdf, kdfSalt } };
      },
    });
    render(
      <>
        <RegisterFlow />
        <State />
      </>,
      { wrapper },
    );
    await screen.findByRole('heading', { name: 'Choose your master password' });
    expect(window.location.href).not.toContain(token);
    const button = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Create account' });

    await type('New master password', 'Password1234!');
    await type('Repeat the password', 'Password1234!');
    await userEvent.click(screen.getByRole('checkbox'));
    await screen.findByText(/Too easy to guess/, {}, { timeout: 12_000 });
    expect(button().disabled).toBe(true);

    await userEvent.clear(screen.getByLabelText('New master password'));
    await userEvent.clear(screen.getByLabelText('Repeat the password'));
    await type('New master password', PASSWORD);
    await type('Repeat the password', PASSWORD);
    await waitFor(() => expect(button().disabled).toBe(false));
    await userEvent.click(button());
    await waitFor(() => expect(status()).toBe('unlocked'), { timeout: 12_000 });
    expect(calls.map(({ body }) => body).join('')).not.toContain('violet');
  });
});

it('reads a link that is opened in a tab with this page, and clears the address', async () => {
  stubServer({
    'GET /auth/session': () => refuse(401, 'not_signed_in'),
    'POST /auth/register/check': () => refuse(400, 'link_invalid'),
  });
  render(<RegisterFlow />, { wrapper });
  await screen.findByRole('button', { name: 'Send link' });
  window.location.hash = '#token=abc';
  expect((await screen.findByRole('alert')).textContent).toMatch(/link has expired/);
  expect(window.location.hash).toBe('');
});

it('gives no field a name, so nothing typed can be sent by a form without its script', () => {
  stubServer({ 'GET /auth/session': () => refuse(401, 'not_signed_in') });
  for (const Screen of [LoginForm, RegisterFlow, RecoverFlow]) {
    const { container, unmount } = render(<Screen />, { wrapper });
    const form = container.querySelector('form');
    expect(form?.method).toBe('post');
    expect([...new FormData(form ?? undefined).keys()]).toEqual([]);
    unmount();
  }
});
