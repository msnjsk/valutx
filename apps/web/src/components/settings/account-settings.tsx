'use client';
import { Notice } from '@vaultx/ui';
import { useState } from 'react';
import { Form } from '@/components/account/form';
import { useNewPassword } from '@/components/account/new-password';
import { api } from '@/lib/api';
import { credentialsForNewPassword, vaultKeyId } from '@vaultx/vault-client';
import { useAction } from '@/lib/use-action';
import { useSession, useVault } from '@/lib/vault';
import { useProof } from './proof';
import { Block } from './block';

export function AccountSettings() {
  const session = useSession();
  const { open } = useVault();
  const proof = useProof(session);
  const next = useNewPassword(session.user.email);
  const [changed, setChanged] = useState(false);
  const { busy, error, run } = useAction();

  const change = async () => {
    setChanged(false);
    const { proof: proven, wrappingKey } = await proof.prove();
    const { credentials, vaultKey } = await credentialsForNewPassword(
      wrappingKey,
      next.password,
      vaultKeyId(session),
      session.vault.wrappedVaultKey,
    );
    open(await api.changePassword({ ...proven, credentials }), vaultKey);
    proof.clear();
    next.clear();
    setChanged(true);
  };

  return (
    <>
      <Block title="Email address">
        <p className="text-sm">{session.user.email}</p>
      </Block>
      <Block
        title="Change master password"
        text="All other sessions end. If somebody else may know your vault contents, change the stored passwords as well: a new master password does not make old copies unreadable."
      >
        <Form
          busy={busy}
          error={error}
          submit="Change password"
          busyText="Creating keys"
          disabled={!next.ready}
          onSubmit={() => void run(change)}
        >
          {proof.fields}
          {next.fields}
          {changed && <Notice tone="good">The master password was changed.</Notice>}
        </Form>
      </Block>
    </>
  );
}
