'use client';
import { createRecoveryKey, type RecoveryKeys } from '@vaultx/crypto';
import { Button, Notice, TextField } from '@vaultx/ui';
import { useState } from 'react';
import { Form } from '@/components/account/form';
import { api } from '@/lib/api';
import { wrapForRecovery } from '@vaultx/vault-client';
import { useAction } from '@/lib/use-action';
import { useSession, useVault } from '@/lib/vault';
import { Block } from './block';
import { EmergencySettings } from './emergency-settings';
import { useProof } from './proof';

export function RecoverySettings() {
  const session = useSession();
  const { refresh } = useVault();
  const [created, setCreated] = useState<RecoveryKeys & { text: string }>();
  const [saved, setSaved] = useState(false);
  const { busy, error, run } = useAction();
  const since = session.recoveryKeyCreatedAt;

  if (created) {
    return (
      <ConfirmKey
        recovery={created}
        onCancel={() => setCreated(undefined)}
        onSaved={async () => {
          await refresh();
          setCreated(undefined);
          setSaved(true);
        }}
      />
    );
  }
  return (
    <>
      <Block
        title={
          since
            ? `Recovery key created on ${new Date(since).toLocaleDateString(undefined, { dateStyle: 'medium' })}`
            : 'You have no recovery key'
        }
        text="A recovery key is 40 characters on paper. It can open the vault and set a new master password. Whoever has it can do the same, so keep it away from this computer."
      >
        <div className="flex flex-col items-start gap-3">
          {saved && <Notice tone="good">The recovery key is active.</Notice>}
          {error && <Notice tone="bad">{error}</Notice>}
          <Button
            variant="primary"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                setSaved(false);
                setCreated(await createRecoveryKey());
              })
            }
          >
            {since ? 'Replace recovery key' : 'Create recovery key'}
          </Button>
        </div>
      </Block>
      {since && <RemoveKey onRemoved={() => setSaved(false)} />}
      <EmergencySettings />
    </>
  );
}

/** Nothing is stored until the user has shown that the key was written down. */
function ConfirmKey({
  recovery,
  onCancel,
  onSaved,
}: {
  recovery: RecoveryKeys & { text: string };
  onCancel: () => void;
  onSaved: () => Promise<void>;
}) {
  const session = useSession();
  const proof = useProof(session);
  const [typed, setTyped] = useState('');
  const { busy, error, setError, run } = useAction();
  const groups = recovery.text.split('-');
  const matches = typed.trim().toUpperCase() === groups.at(-1);
  const save = async () => {
    const { proof: proven, wrappingKey } = await proof.prove();
    const wrapped = await wrapForRecovery(session, wrappingKey, recovery);
    await api.setRecoveryKey({ ...proven, ...wrapped });
    await onSaved();
  };
  return (
    <Block
      title="Write down your recovery key"
      text="It is shown only now. An older recovery key stops working when you activate this one."
    >
      <p className="mb-4 grid grid-cols-5 gap-x-3 gap-y-1 rounded-md border border-line bg-canvas p-3 font-mono text-sm">
        {groups.map((group, index) => (
          <span key={index}>{group}</span>
        ))}
      </p>
      <Form
        busy={busy}
        error={error}
        submit="Activate recovery key"
        onSubmit={() => {
          if (matches) void run(save);
          else setError('This is not the last group of the key above.');
        }}
        secondary={<Button onClick={onCancel}>Cancel</Button>}
      >
        <TextField
          label="Type the last group from your paper"
          autoComplete="off"
          spellCheck={false}
          required
          maxLength={8}
          value={typed}
          onChange={(event) => setTyped(event.target.value)}
          className="font-mono"
        />
        {proof.fields}
      </Form>
    </Block>
  );
}

function RemoveKey({ onRemoved }: { onRemoved: () => void }) {
  const session = useSession();
  const { refresh } = useVault();
  const proof = useProof(session);
  const { busy, error, run } = useAction();
  const remove = async () => {
    const { proof: proven } = await proof.prove();
    await api.removeRecoveryKey(proven);
    proof.clear();
    onRemoved();
    await refresh();
  };
  return (
    <Block
      title="Remove recovery key"
      text="After this, a forgotten master password means that the vault is lost."
    >
      <Form busy={busy} error={error} submit="Remove" onSubmit={() => void run(remove)}>
        {proof.fields}
      </Form>
    </Block>
  );
}
