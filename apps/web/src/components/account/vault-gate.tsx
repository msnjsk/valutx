'use client';
import { Button, PasswordField } from '@vaultx/ui';
import type { Session } from '@vaultx/validation';
import { useRouter } from 'next/navigation';
import { type ReactNode, useEffect, useState } from 'react';
import { openVault, passwordKeys } from '@vaultx/vault-client';
import { useSignOut } from '@/components/sign-out';
import { useAction } from '@/lib/use-action';
import { useVault } from '@/lib/vault';
import { VaultDataProvider } from '@/lib/vault-data';
import { VaultHealthProvider } from '@/lib/vault-health';
import { AccountCard } from './account-card';
import { Form } from './form';

/** Shows the pages of the vault only while it is unlocked. The API checks the session itself. */
export function VaultGate({ children }: { children: ReactNode }) {
  const router = useRouter();
  const { state, refresh } = useVault();
  const { status } = state;
  useEffect(() => {
    if (status === 'signed-out') router.replace('/login');
  }, [status, router]);

  if (status === 'unlocked') {
    return (
      <VaultDataProvider
        vaultKey={state.vaultKey}
        vaultId={state.session.vault.id}
        keyVersion={state.session.vault.keyVersion}
      >
        <VaultHealthProvider>{children}</VaultHealthProvider>
      </VaultDataProvider>
    );
  }
  if (status === 'locked') return <Unlock session={state.session} />;
  if (status === 'unreachable') {
    return (
      <AccountCard title="The server cannot be reached" intro="Check your connection.">
        <Button variant="primary" className="self-start" onClick={() => void refresh()}>
          Try again
        </Button>
      </AccountCard>
    );
  }
  return (
    <p role="status" className="p-6 text-sm text-ink-muted">
      Loading
    </p>
  );
}

/** Works without asking the server: the wrapped key opens only with the right password. */
function Unlock({ session }: { session: Session }) {
  const { open } = useVault();
  const signingOut = useSignOut();
  const [password, setPassword] = useState('');
  const { busy, error, run } = useAction();
  const unlock = async () => {
    const { wrappingKey } = await passwordKeys(password, session);
    open(session, await openVault(session, wrappingKey));
  };
  return (
    <AccountCard title="Vault is locked" intro={`Signed in as ${session.user.email}.`}>
      <Form
        busy={busy}
        error={error}
        submit="Unlock"
        busyText="Unlocking"
        onSubmit={() => void run(unlock)}
        secondary={
          <>
            <Button variant="ghost" disabled={signingOut.busy} onClick={signingOut.signOut}>
              Sign out
            </Button>
            {signingOut.dialog}
          </>
        }
      >
        <PasswordField
          label="Master password"
          autoComplete="current-password"
          required
          autoFocus
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
      </Form>
    </AccountCard>
  );
}
