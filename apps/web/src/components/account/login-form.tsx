'use client';
import { Button, Checkbox, PasswordField, TextField } from '@vaultx/ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { hasCode } from '@/lib/errors';
import { openVault, type PasswordKeys, passwordKeys } from '@/lib/keys';
import { useAction } from '@/lib/use-action';
import { useVault } from '@/lib/vault';
import { AccountCard } from './account-card';
import { CodeField, Form } from './form';

export function LoginForm() {
  const router = useRouter();
  const { state, open } = useVault();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [trustDevice, setTrustDevice] = useState(false);
  /** Set while the second factor is missing, so the password is not derived twice. */
  const [keys, setKeys] = useState<PasswordKeys | null>(null);
  const { busy, error, setError, run } = useAction();

  const signedIn = state.status === 'locked' || state.status === 'unlocked';
  useEffect(() => {
    if (signedIn) router.replace('/');
  }, [signedIn, router]);

  async function signIn(proven: PasswordKeys, secondFactor?: string) {
    const { authenticationKey, wrappingKey } = proven;
    try {
      const session = await api.login({
        email,
        authenticationKey,
        code: secondFactor,
        trustDevice,
      });
      open(session, await openVault(session, wrappingKey));
    } catch (failure) {
      if (secondFactor || !hasCode(failure, 'second_factor_required')) throw failure;
      setKeys(proven);
      setPassword('');
    }
  }

  if (keys) {
    const back = () => {
      setKeys(null);
      setCode('');
      setError(undefined);
    };
    return (
      <AccountCard title="Enter your code" intro={`Signing in as ${email}.`}>
        <Form
          busy={busy}
          error={error}
          submit="Sign in"
          onSubmit={() => void run(() => signIn(keys, code.trim()))}
          secondary={
            <Button variant="ghost" onClick={back}>
              Back
            </Button>
          }
        >
          <CodeField value={code} onChange={setCode} autoFocus />
          <Checkbox
            checked={trustDevice}
            onChange={(event) => setTrustDevice(event.target.checked)}
          >
            Do not ask for a code on this device for 30 days
          </Checkbox>
        </Form>
      </AccountCard>
    );
  }
  return (
    <AccountCard
      title="Sign in"
      footer={
        <>
          <span>
            New here? <Link href="/register">Create an account</Link>
          </span>
          <span>
            Forgot your master password? <Link href="/recover">Use your recovery key</Link>
          </span>
        </>
      }
    >
      <Form
        busy={busy}
        error={error}
        submit="Sign in"
        busyText="Signing in"
        onSubmit={() =>
          void run(async () => signIn(await passwordKeys(password, await api.parameters(email))))
        }
      >
        <TextField
          label="Email address"
          type="email"
          autoComplete="username"
          required
          value={email}
          onChange={(event) => setEmail(event.target.value)}
        />
        <PasswordField
          label="Master password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
      </Form>
    </AccountCard>
  );
}
