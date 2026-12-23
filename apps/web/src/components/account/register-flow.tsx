'use client';
import { Checkbox, Notice, TextField } from '@vaultx/ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { errorText } from '@/lib/errors';
import { createAccountKeys } from '@/lib/keys';
import { useAction } from '@/lib/use-action';
import { useVault } from '@/lib/vault';
import { AccountCard } from './account-card';
import { Form } from './form';
import { useNewPassword } from './new-password';

type Step =
  | { name: 'loading' }
  | { name: 'email'; problem?: string }
  | { name: 'sent'; email: string }
  | { name: 'password'; email: string; token: string };

const signInLink = (
  <span>
    Already registered? <Link href="/login">Sign in</Link>
  </span>
);

export function RegisterFlow() {
  const [step, setStep] = useState<Step>({ name: 'loading' });

  useEffect(() => {
    const read = () => {
      const token = /^#token=([\w-]+)$/.exec(window.location.hash)?.[1];
      // Out of the address bar and the history at once.
      if (window.location.hash) window.history.replaceState(null, '', window.location.pathname);
      if (!token) {
        // React runs effects twice in development; the first run has read the token already.
        setStep((step) => (step.name === 'loading' ? { name: 'email' } : step));
        return;
      }
      api
        .checkRegistration(token)
        .then((email) => setStep({ name: 'password', email, token }))
        .catch((error: unknown) => setStep({ name: 'email', problem: errorText(error) }));
    };
    read();
    // The link was opened in a tab that already shows this page.
    window.addEventListener('hashchange', read);
    return () => window.removeEventListener('hashchange', read);
  }, []);

  if (step.name === 'loading') return <AccountCard title="Create account" />;
  if (step.name === 'sent') {
    return (
      <AccountCard
        title="Check your mail"
        intro={`If ${step.email} can be used, a message with a link is on its way. The link works once, for one hour.`}
        footer={signInLink}
      />
    );
  }
  if (step.name === 'password') return <ChoosePassword email={step.email} token={step.token} />;
  return <AskEmail problem={step.problem} onSent={(email) => setStep({ name: 'sent', email })} />;
}

function AskEmail({
  problem,
  onSent,
}: {
  problem?: string | undefined;
  onSent: (email: string) => void;
}) {
  const [email, setEmail] = useState('');
  const { busy, error, run } = useAction();
  return (
    <AccountCard
      title="Create account"
      intro="First confirm your email address. You choose the master password after that."
      footer={signInLink}
    >
      <Form
        busy={busy}
        error={error ?? problem}
        submit="Send link"
        onSubmit={() =>
          void run(async () => {
            await api.startRegistration(email);
            onSent(email.trim());
          })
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
      </Form>
    </AccountCard>
  );
}

function ChoosePassword({ email, token }: { email: string; token: string }) {
  const router = useRouter();
  const { open } = useVault();
  const [understood, setUnderstood] = useState(false);
  const next = useNewPassword(email);
  const { busy, error, run } = useAction();

  const create = async () => {
    const userId = crypto.randomUUID();
    const vaultId = crypto.randomUUID();
    const { credentials, vaultKey } = await createAccountKeys(next.password, {
      userId,
      vaultId,
      keyVersion: 1,
    });
    const session = await api.finishRegistration({ token, userId, vaultId, credentials });
    next.clear();
    open(session, vaultKey);
    router.replace('/');
  };

  return (
    <AccountCard
      title="Choose your master password"
      intro="It encrypts your vault on this device and is never sent to the server."
    >
      <Form
        busy={busy}
        error={error}
        submit="Create account"
        busyText="Creating keys"
        disabled={!next.ready || !understood}
        onSubmit={() => void run(create)}
      >
        <TextField label="Email address" autoComplete="username" readOnly value={email} />
        {next.fields}
        <Notice tone="warn">
          Nobody can reset this password, not even the administrator. Without it and without a
          recovery key, everything in the vault is lost.
        </Notice>
        <Checkbox checked={understood} onChange={(event) => setUnderstood(event.target.checked)}>
          I understand that a forgotten master password cannot be reset
        </Checkbox>
      </Form>
    </AccountCard>
  );
}
