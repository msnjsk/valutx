'use client';
import { Checkbox, Notice } from '@vaultx/ui';
import { openVault, passwordKeys } from '@vaultx/vault-client';
import { useState } from 'react';
import { Form } from '@/components/account/form';
import { useNewPassword } from '@/components/account/new-password';
import { WhenLoaded } from '@/components/vault/data-notice';
import { api } from '@/lib/api';
import { backupContent, createBackup } from '@/lib/backup';
import { downloadFile, readFiles, saveFile, sizeText } from '@/lib/files';
import { useAction } from '@/lib/use-action';
import { useSession } from '@/lib/vault';
import { useVaultData } from '@/lib/vault-data';
import { PasswordField } from '@vaultx/ui';
import { Block } from './block';

export function ExportSettings() {
  return (
    <WhenLoaded>
      <Backup />
    </WhenLoaded>
  );
}

function Backup() {
  const session = useSession();
  const { store, items, folders, tags, unreadable, pending } = useVaultData();
  const [master, setMaster] = useState('');
  const [withFiles, setWithFiles] = useState(true);
  const [progress, setProgress] = useState<number>();
  const [saved, setSaved] = useState<{ name: string; size: number; lost: number }>();
  const chosen = useNewPassword(session.user.email, {
    label: 'Password for the backup',
    hint: 'Use another one than your master password, and keep it on paper with your recovery key.',
  });
  const { busy, error, run } = useAction();

  const create = async () => {
    setSaved(undefined);
    // Somebody at an open vault must not be able to take all of it along in one step.
    const { wrappingKey } = await passwordKeys(master, session);
    const key = await openVault(session, wrappingKey);
    const signal = new AbortController().signal;
    try {
      const history = await store.allHistory();
      const list = withFiles ? await readFiles(key, (await api.attachments()).attachments) : null;
      const files = (list?.files ?? []).map((file) => ({
        itemId: file.itemId,
        name: file.name,
        size: file.size,
        load: () => downloadFile(key, file, { signal }),
      }));
      const content = backupContent({ items, folders, tags }, history, files);
      setProgress(0);
      const parts = await createBackup(chosen.password, content, files, setProgress);
      const name = `vaultx-backup-${new Date().toISOString().slice(0, 10)}.vaultx`;
      saveFile(parts, name);
      const size = parts.reduce((sum, part) => sum + part.length, 0);
      setSaved({ name, size, lost: unreadable.size + (list?.unreadable ?? 0) });
      setMaster('');
      chosen.clear();
    } finally {
      setProgress(undefined);
    }
  };

  return (
    <Block
      title="Create an encrypted backup"
      text="One file with your items, the trash, folders, tags and earlier passwords. It opens only with its own password, also on another server and without your account. Nobody can help if you forget that password."
    >
      <div className="flex flex-col gap-4">
        {saved && (
          <Notice tone="good">
            {saved.name} was created ({sizeText(saved.size)}). Check that your browser has saved it,
            and keep it on another device.
          </Notice>
        )}
        {saved && saved.lost > 0 && (
          <Notice tone="warn">
            Entries that could not be opened are not in the backup: {saved.lost}.
          </Notice>
        )}
        {pending.size > 0 && (
          <Notice tone="warn">
            Some changes are only on this device. They are in the backup, but earlier passwords of
            these items may be missing.
          </Notice>
        )}
        <Form
          busy={busy}
          error={error}
          submit="Create backup"
          busyText="Encrypting"
          disabled={!chosen.ready}
          onSubmit={() => void run(create)}
        >
          {chosen.fields}
          <Checkbox checked={withFiles} onChange={(event) => setWithFiles(event.target.checked)}>
            Include files that are attached to items
          </Checkbox>
          <PasswordField
            label="Current master password"
            secretName="master password"
            autoComplete="current-password"
            required
            value={master}
            onChange={(event) => setMaster(event.target.value)}
          />
          {progress !== undefined && (
            <progress aria-label="Backup" max={1} value={progress} className="w-full" />
          )}
        </Form>
        <p className="text-sm text-pretty text-ink-muted">
          VaultX does not export readable files. They would hold every password in plain text.
        </p>
      </div>
    </Block>
  );
}
