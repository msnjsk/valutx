'use client';
import { Button, Notice, SelectField, TextField } from '@vaultx/ui';
import {
  AUTO_LOCK_SECONDS,
  CLIPBOARD_CLEAR_SECONDS,
  PASSWORD_HISTORY_LIMITS,
  type Settings,
  TRASH_RETENTION_DAYS,
  type TwoFactorSetup,
} from '@vaultx/validation';
import qrcode from 'qrcode-generator';
import { useMemo, useState } from 'react';
import { Form } from '@/components/account/form';
import { api } from '@/lib/api';
import { useAction } from '@/lib/use-action';
import { useSession, useVault } from '@/lib/vault';
import { Block } from './block';
import { useProof } from './proof';

export function SecuritySettings() {
  return (
    <>
      <TwoFactor />
      <VaultSettings />
    </>
  );
}

function TwoFactor() {
  const session = useSession();
  const [codes, setCodes] = useState<string[]>();
  if (codes) return <NewCodes codes={codes} onDone={() => setCodes(undefined)} />;
  return session.twoFactorEnabled ? (
    <ManageTwoFactor onCodes={setCodes} />
  ) : (
    <SetUpTwoFactor onCodes={setCodes} />
  );
}

/** Drawn as one path, so no HTML is injected and no other server sees the secret. */
function QrCode({ text }: { text: string }) {
  const { size, path } = useMemo(() => {
    const code = qrcode(0, 'M');
    code.addData(text);
    code.make();
    const size = code.getModuleCount();
    let path = '';
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) if (code.isDark(y, x)) path += `M${x} ${y}h1v1h-1z`;
    }
    return { size, path };
  }, [text]);
  return (
    <svg
      role="img"
      aria-label="QR code for the authenticator app"
      viewBox={`-4 -4 ${size + 8} ${size + 8}`}
      shapeRendering="crispEdges"
      className="size-48 rounded-md border border-line bg-white text-black"
    >
      <path d={path} fill="currentColor" />
    </svg>
  );
}

function SetUpTwoFactor({ onCodes }: { onCodes: (codes: string[]) => void }) {
  const session = useSession();
  const { refresh } = useVault();
  const proof = useProof(session);
  const [setup, setSetup] = useState<TwoFactorSetup>();
  const [code, setCode] = useState('');
  const { busy, error, run } = useAction();

  if (!setup) {
    const start = async () => {
      const { proof: proven } = await proof.prove();
      setSetup(await api.startTwoFactor(proven));
      proof.clear();
    };
    return (
      <Block
        title="Two-factor authentication is off"
        text="With it, signing in also needs a code from an authenticator app. It protects the account; the vault itself is protected by the master password."
      >
        <Form busy={busy} error={error} submit="Set up" onSubmit={() => void run(start)}>
          {proof.fields}
        </Form>
      </Block>
    );
  }
  const enable = async () => {
    const codes = await api.enableTwoFactor(code.trim());
    onCodes(codes);
    await refresh();
  };
  return (
    <Block
      title="Set up your authenticator app"
      text="Scan the picture, or type the key into the app. Then enter the code that the app shows."
    >
      <div className="mb-4 flex flex-col gap-3">
        <QrCode text={setup.uri} />
        <p className="font-mono text-sm break-all">{setup.secret.match(/.{4}/g)?.join(' ')}</p>
      </div>
      <Form busy={busy} error={error} submit="Turn on" onSubmit={() => void run(enable)}>
        <TextField
          label="Code"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="\s*\d{6}\s*"
          title="Six digits"
          required
          value={code}
          onChange={(event) => setCode(event.target.value)}
          className="font-mono"
        />
      </Form>
    </Block>
  );
}

function ManageTwoFactor({ onCodes }: { onCodes: (codes: string[]) => void }) {
  const session = useSession();
  const { refresh } = useVault();
  const proof = useProof(session);
  const { busy, error, run } = useAction();
  const replace = async () => {
    const { proof: proven } = await proof.prove();
    onCodes(await api.newRecoveryCodes(proven));
  };
  const disable = async () => {
    const { proof: proven } = await proof.prove();
    await api.disableTwoFactor(proven);
    proof.clear();
    await refresh();
  };
  return (
    <Block
      title="Two-factor authentication is on"
      text="Signing in on a new device needs a code. Both changes below need your password and a code."
    >
      <Form
        busy={busy}
        error={error}
        submit="Create new recovery codes"
        onSubmit={() => void run(replace)}
        secondary={
          <Button disabled={busy} onClick={() => void run(disable)}>
            Turn off
          </Button>
        }
      >
        {proof.fields}
      </Form>
    </Block>
  );
}

function NewCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  return (
    <Block
      title="Save your recovery codes"
      text="Each code works once in place of the authenticator app, for example after losing the phone. They are shown only now. They do not open the vault and do not replace the master password."
    >
      <ul className="mb-4 grid grid-cols-1 gap-x-6 gap-y-1 rounded-md border border-line bg-canvas p-3 font-mono text-sm sm:grid-cols-2">
        {codes.map((code) => (
          <li key={code}>{code}</li>
        ))}
      </ul>
      <Button variant="primary" onClick={onDone}>
        I have saved them
      </Button>
    </Block>
  );
}

const minutes = (seconds: number) => (seconds === 60 ? '1 minute' : `${seconds / 60} minutes`);
const days = (count: number) => (count === 365 ? '1 year' : `${count} days`);

function VaultSettings() {
  const session = useSession();
  return (
    <>
      <Choice
        title="Auto-lock"
        text="The vault locks after this time without a key press or click."
        label="Lock after"
        value={session.autoLockSeconds}
        values={AUTO_LOCK_SECONDS}
        name={minutes}
        toSettings={(autoLockSeconds) => ({ autoLockSeconds })}
      />
      <Choice
        title="Clipboard"
        text="A copied value is removed from the clipboard after this time, as soon as this page is in front. A clipboard manager on your computer may keep its own copy."
        label="Clear after"
        value={session.clipboardClearSeconds}
        values={CLIPBOARD_CLEAR_SECONDS}
        name={(seconds) => (seconds < 60 ? `${seconds} seconds` : minutes(seconds))}
        toSettings={(clipboardClearSeconds) => ({ clipboardClearSeconds })}
      />
      <Choice
        title="Trash"
        text="Items in the trash are deleted for good after this time. A shorter time also applies to what is in the trash now."
        label="Delete after"
        value={session.trashRetentionDays}
        values={TRASH_RETENTION_DAYS}
        name={days}
        toSettings={(trashRetentionDays) => ({ trashRetentionDays })}
      />
      <Choice
        title="Password history"
        text="How many earlier passwords are kept for each item, encrypted like the item. A smaller number deletes the oldest ones at once."
        label="Keep"
        value={session.passwordHistoryLimit}
        values={PASSWORD_HISTORY_LIMITS}
        name={(count) => (count === 0 ? 'None' : `The last ${count}`)}
        toSettings={(passwordHistoryLimit) => ({ passwordHistoryLimit })}
      />
    </>
  );
}

function Choice<const Value extends number>({
  title,
  text,
  label,
  value,
  values,
  name,
  toSettings,
}: {
  title: string;
  text: string;
  label: string;
  value: number;
  values: readonly Value[];
  name: (value: number) => string;
  toSettings: (value: Value) => Settings;
}) {
  const { refresh } = useVault();
  const { busy, error, run } = useAction();
  const save = (text: string) => {
    const chosen = values.find((entry) => String(entry) === text);
    if (chosen === undefined) return;
    void run(async () => {
      await api.updateSettings(toSettings(chosen));
      await refresh();
    });
  };
  return (
    <Block title={title} text={text}>
      <SelectField
        label={label}
        hideLabel
        disabled={busy}
        value={String(value)}
        onChange={save}
        options={values.map((entry) => [String(entry), name(entry)] as const)}
        className="w-auto"
      />
      {error && (
        <div className="mt-3">
          <Notice tone="bad">{error}</Notice>
        </div>
      )}
    </Block>
  );
}
