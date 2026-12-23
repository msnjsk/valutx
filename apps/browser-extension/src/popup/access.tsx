/** Everything before the vault is open: the server, the account, the master password. */
import { Button, Checkbox, PasswordField, TextField } from '@vaultx/ui';
import { hasCode, type PasswordKeys } from '@vaultx/vault-client';
import { useState } from 'react';
import { forgetAccount, permissionFor, serverAddress, writeLocal } from '../storage';
import { Form, useAction } from './parts';
import { keysFor, signIn, signOut, unlock } from './session';

/** The browser asks the user. It may close the popup for that, so the address is stored first. */
async function askForAccess(server: string): Promise<boolean> {
  return chrome.permissions.request({ origins: [permissionFor(server)] });
}

export function Connect({ known, onDone }: { known: string | undefined; onDone: () => void }) {
  const [address, setAddress] = useState(known ?? '');
  const { busy, error, setError, run } = useAction();
  const connect = () => {
    const server = serverAddress(address);
    if (!server) {
      setError('Enter the address of your server. It has to start with https://.');
      return;
    }
    void run(async () => {
      // Asking has to follow the click directly, so the address is stored at the same time.
      const [isAllowed] = await Promise.all([askForAccess(server), writeLocal({ server })]);
      if (isAllowed) onDone();
      else setError('Without this permission the extension cannot reach your server.');
    });
  };
  return (
    <Form busy={busy} error={error} submit="Connect" onSubmit={connect}>
      <p className="text-sm text-pretty text-ink-muted">
        Enter the address where you open VaultX in the browser. The extension then asks for access
        to this server only.
      </p>
      <TextField
        label="Server address"
        placeholder="https://"
        autoComplete="url"
        spellCheck={false}
        autoFocus
        required
        value={address}
        onChange={(event) => setAddress(event.target.value)}
      />
    </Form>
  );
}

const other = async (onDone: () => void) => {
  await forgetAccount();
  onDone();
};

export function SignIn({
  server,
  email: known,
  onDone,
}: {
  server: string;
  email: string | undefined;
  onDone: () => void;
}) {
  const [email, setEmail] = useState(known ?? '');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [trustDevice, setTrustDevice] = useState(false);
  /** Set while the second factor is missing, so the password is not derived twice. */
  const [keys, setKeys] = useState<PasswordKeys | null>(null);
  const { busy, error, setError, run } = useAction();

  if (keys) {
    const back = () => {
      setKeys(null);
      setCode('');
      setError(undefined);
    };
    const send = () =>
      void run(async () => {
        await signIn(server, email, keys, { code: code.trim(), trustDevice });
        onDone();
      });
    return (
      <Form
        busy={busy}
        error={error}
        submit="Sign in"
        onSubmit={send}
        secondary={
          <Button variant="ghost" onClick={back}>
            Back
          </Button>
        }
      >
        <TextField
          label="Code"
          hint="Six digits from your authenticator app, or one of your recovery codes."
          autoComplete="one-time-code"
          spellCheck={false}
          maxLength={30}
          required
          autoFocus
          value={code}
          onChange={(event) => setCode(event.target.value)}
          className="font-mono"
        />
        <Checkbox checked={trustDevice} onChange={(event) => setTrustDevice(event.target.checked)}>
          Do not ask for a code in this browser for 30 days
        </Checkbox>
      </Form>
    );
  }
  const start = () =>
    void run(async () => {
      const derived = await keysFor(server, email, password);
      try {
        await signIn(server, email, derived);
        onDone();
      } catch (failure) {
        if (!hasCode(failure, 'second_factor_required')) throw failure;
        setKeys(derived);
        setPassword('');
      }
    });
  return (
    <Form
      busy={busy}
      error={error}
      submit="Sign in"
      busyText="Signing in"
      onSubmit={start}
      secondary={
        <Button variant="ghost" onClick={() => void other(onDone)}>
          Other server
        </Button>
      }
    >
      <p className="text-sm break-all text-ink-muted">{server}</p>
      <TextField
        label="Email address"
        type="email"
        autoComplete="off"
        required
        autoFocus={!known}
        value={email}
        onChange={(event) => setEmail(event.target.value)}
      />
      <PasswordField
        label="Master password"
        autoComplete="off"
        required
        autoFocus={Boolean(known)}
        value={password}
        onChange={(event) => setPassword(event.target.value)}
      />
    </Form>
  );
}

export function Unlock({
  server,
  email,
  onDone,
}: {
  server: string;
  email: string | undefined;
  onDone: () => void;
}) {
  const [password, setPassword] = useState('');
  const { busy, error, run } = useAction();
  const send = () =>
    void run(async () => {
      try {
        await unlock(server, password);
      } catch (failure) {
        // The session has ended, so the next step is to sign in.
        if (!hasCode(failure, 'not_signed_in')) throw failure;
      }
      onDone();
    });
  const leave = async () => {
    await signOut(server);
    onDone();
  };
  return (
    <Form
      busy={busy}
      error={error}
      submit="Unlock"
      busyText="Unlocking"
      onSubmit={send}
      secondary={
        <Button variant="ghost" onClick={() => void leave()}>
          Sign out
        </Button>
      }
    >
      <p className="text-sm break-all text-ink-muted">The vault of {email} is locked.</p>
      <PasswordField
        label="Master password"
        autoComplete="off"
        required
        autoFocus
        value={password}
        onChange={(event) => setPassword(event.target.value)}
      />
    </Form>
  );
}
