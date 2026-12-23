'use client';
import { readRecoveryKey, type WrappingKey } from '@vaultx/crypto';
import { TextField } from '@vaultx/ui';
import type { RecoveryTicket } from '@vaultx/validation';
import Link from 'next/link';
import { useState } from 'react';
import { api } from '@/lib/api';
import { hasCode } from '@/lib/errors';
import { credentialsForNewPassword, toText } from '@/lib/keys';
import { useAction } from '@/lib/use-action';
import { AccountCard } from './account-card';
import { CodeField, Form } from './form';
import { useNewPassword } from './new-password';

interface Opened {
  ticket: RecoveryTicket;
  wrappingKey: WrappingKey;
}

export function RecoverFlow() {
  const [email, setEmail] = useState('');
  const [key, setKey] = useState('');
  const [code, setCode] = useState('');
  const [needsCode, setNeedsCode] = useState(false);
  const [opened, setOpened] = useState<Opened>();
  const [done, setDone] = useState(false);
  const { busy, error, run } = useAction();

  const start = async () => {
    const { authenticationKey, wrappingKey } = await readRecoveryKey(key);
    try {
      const ticket = await api.startRecovery({
        email,
        recoveryAuthenticationKey: toText(authenticationKey),
        code: needsCode ? code.trim() : undefined,
      });
      setKey('');
      setOpened({ ticket, wrappingKey });
    } catch (failure) {
      if (hasCode(failure, 'invalid_credentials')) {
        throw new RecoveryRefused();
      }
      if (needsCode || !hasCode(failure, 'second_factor_required')) throw failure;
      setNeedsCode(true);
    }
  };

  const [refused, setRefused] = useState(false);
  const submit = () =>
    void run(async () => {
      setRefused(false);
      try {
        await start();
      } catch (failure) {
        if (!(failure instanceof RecoveryRefused)) throw failure;
        setRefused(true);
      }
    });

  if (done) {
    return (
      <AccountCard
        title="New password is set"
        intro="All sessions were ended, and the recovery key that you used no longer works. After signing in, create a new one in the settings."
        footer={<Link href="/login">Sign in</Link>}
      />
    );
  }
  if (opened) return <SetPassword email={email} opened={opened} onDone={() => setDone(true)} />;
  return (
    <AccountCard
      title="Use your recovery key"
      intro="With the recovery key you can open the vault and set a new master password. Without the key this is not possible, and nobody can do it for you."
      footer={<Link href="/login">Back to sign in</Link>}
    >
      <Form
        busy={busy}
        error={
          refused
            ? 'The email address and the recovery key do not belong together, or the key was replaced.'
            : error
        }
        submit="Continue"
        onSubmit={submit}
      >
        <TextField
          label="Email address"
          type="email"
          autoComplete="username"
          required
          value={email}
          onChange={(event) => setEmail(event.target.value)}
        />
        <TextField
          label="Recovery key"
          hint="Ten groups of four characters."
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          required
          value={key}
          onChange={(event) => setKey(event.target.value)}
          className="font-mono"
        />
        {needsCode && <CodeField value={code} onChange={setCode} autoFocus />}
      </Form>
    </AccountCard>
  );
}

class RecoveryRefused extends Error {}

function SetPassword({
  email,
  opened,
  onDone,
}: {
  email: string;
  opened: Opened;
  onDone: () => void;
}) {
  const next = useNewPassword(email);
  const { busy, error, run } = useAction();
  const save = async () => {
    const { ticket, userId, vault } = opened.ticket;
    const { credentials } = await credentialsForNewPassword(
      opened.wrappingKey,
      next.password,
      { userId, vaultId: vault.id, keyVersion: vault.keyVersion },
      vault.wrappedVaultKey,
    );
    await api.finishRecovery({ ticket, credentials });
    next.clear();
    onDone();
  };
  return (
    <AccountCard
      title="Choose a new master password"
      intro="Your recovery key opened the vault. Finish within 15 minutes."
    >
      <Form
        busy={busy}
        error={error}
        submit="Set password"
        busyText="Creating keys"
        disabled={!next.ready}
        onSubmit={() => void run(save)}
      >
        {next.fields}
      </Form>
    </AccountCard>
  );
}
