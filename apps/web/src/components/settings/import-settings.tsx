'use client';
import { Button, Checkbox, cn, Notice, PasswordField, SelectField } from '@vaultx/ui';
import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useMemo, useRef, useState } from 'react';
import { Form } from '@/components/account/form';
import { WhenLoaded } from '@/components/vault/data-notice';
import { api } from '@/lib/api';
import { type OpenBackup, openBackup, planRestore } from '@/lib/backup';
import { readFiles, uploadFile } from '@/lib/files';
import {
  type Column,
  COLUMNS,
  type CsvProblem,
  MAX_IMPORT_BYTES,
  MAX_IMPORT_ROWS,
  parseCsv,
  planImport,
  readCandidates,
  readTable,
  readText,
  type Table,
} from '@/lib/import-csv';
import { useAction } from '@/lib/use-action';
import { useVaultKey } from '@/lib/vault';
import { useVaultData } from '@/lib/vault-data';
import { without } from '@vaultx/vault-client';
import { Block } from './block';

const count = (number: number, one: string, many: string) =>
  number === 1 ? `1 ${one}` : `${number} ${many}`;
const itemCount = (number: number) => count(number, 'item', 'items');
const PREVIEW_ROWS = 200;

export function ImportSettings() {
  return (
    <WhenLoaded>
      <CsvImport />
      <Restore />
    </WhenLoaded>
  );
}

function ChooseFile({
  label,
  accept,
  disabled,
  onChoose,
}: {
  label: string;
  accept: string;
  disabled: boolean;
  onChoose: (file: File) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={input}
        type="file"
        accept={accept}
        hidden
        aria-label={label}
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) onChoose(file);
        }}
      />
      <Button disabled={disabled} onClick={() => input.current?.click()}>
        {label}
      </Button>
    </>
  );
}

// ---------------------------------------------------------------- CSV

const PROBLEMS: Record<CsvProblem, string> = {
  empty: 'There are no entries in this file.',
  'open-quote': 'This file is not complete: a quotation mark is never closed. Export it again.',
  'no-header': 'The first line has to name the columns, for example name, url, username, password.',
  'too-many': `One file can have up to ${MAX_IMPORT_ROWS.toLocaleString()} entries.`,
};

function CsvImport() {
  const { writable } = useVaultData();
  const [file, setFile] = useState<{ name: string; table: Table }>();
  const [done, setDone] = useState<{ name: string; added: number }>();
  const { busy, error, setError, run } = useAction();
  const choose = (chosen: File) =>
    void run(async () => {
      setDone(undefined);
      setFile(undefined);
      if (chosen.size > MAX_IMPORT_BYTES) {
        setError('This file is too large for a list of passwords.');
        return;
      }
      const text = await readText(chosen);
      if (text === undefined) {
        setError('The text encoding is not UTF-8. Save the file as “CSV UTF-8” and try again.');
        return;
      }
      const { rows, problem } = parseCsv(text);
      const table = problem ? undefined : readTable(rows);
      if (table) setFile({ name: chosen.name, table });
      else setError(PROBLEMS[problem ?? 'no-header']);
    });
  return (
    <Block
      title="Take over a CSV file"
      text="From Bitwarden, Chrome, Edge, Firefox, LastPass, 1Password and most other password managers. The file is read on this device and never sent. You see what is in it before anything is saved."
    >
      <div className="flex flex-col items-start gap-4">
        {done && (
          <Notice tone="good">
            {itemCount(done.added)} imported. Now delete “{done.name}” and empty the trash of your
            computer: every password in it can be read by anybody.
          </Notice>
        )}
        {error && <Notice tone="bad">{error}</Notice>}
        {!writable && <Notice tone="warn">This server does not store vault items yet.</Notice>}
        <ChooseFile
          label="Choose a CSV file"
          accept=".csv,text/csv"
          disabled={busy || !writable}
          onChoose={choose}
        />
        {file && (
          <Preview
            key={file.name}
            name={file.name}
            table={file.table}
            onCancel={() => setFile(undefined)}
            onDone={(added) => {
              setFile(undefined);
              setDone({ name: file.name, added });
            }}
          />
        )}
      </div>
    </Block>
  );
}

function Preview({
  name,
  table: initial,
  onCancel,
  onDone,
}: {
  name: string;
  table: Table;
  onCancel: () => void;
  onDone: (added: number) => void;
}) {
  const { store, items, folders, tags } = useVaultData();
  const [table, setTable] = useState(initial);
  const [withPresent, setWithPresent] = useState(false);
  // Not compared again while the entries arrive one after the other.
  const [known] = useState({ items, folders, tags });
  const report = useMemo(() => readCandidates(table, known), [table, known]);
  const { busy, error, run } = useAction();
  const { candidates, rejected, extraColumns } = report;
  const present = candidates.filter(({ isPresent }) => isPresent).length;
  const chosen = candidates.filter(({ isPresent }) => withPresent || !isPresent);
  const warned = candidates.filter(({ warnings }) => warnings.length > 0);
  const save = async () => {
    await store.save(planImport(chosen, known));
    onDone(chosen.length);
  };
  return (
    <div className="flex w-full flex-col gap-4">
      <p className="text-sm">
        <span className="font-medium">{name}</span>
        {table.format === 'other' ? '' : `, from ${table.format}`}: {itemCount(candidates.length)}{' '}
        found.
      </p>
      {table.format === 'other' && (
        <fieldset className="grid gap-3 sm:grid-cols-2">
          <legend className="mb-2 text-sm text-ink-muted">
            Check which column holds what. Columns without a field become custom fields.
          </legend>
          {(Object.keys(COLUMNS) as Column[]).map((column) => (
            <SelectField
              key={column}
              label={COLUMNS[column]}
              value={String(table.mapping[column] ?? '')}
              options={[
                ['', 'Not in the file'],
                ...table.header.map(
                  (label, index) => [String(index), label || `Column ${index + 1}`] as const,
                ),
              ]}
              onChange={(value) => {
                const rest = without(table.mapping, column);
                setTable({
                  ...table,
                  mapping: value === '' ? rest : { ...rest, [column]: Number(value) },
                });
              }}
            />
          ))}
        </fieldset>
      )}
      {present > 0 && (
        <Checkbox checked={withPresent} onChange={(event) => setWithPresent(event.target.checked)}>
          Import {itemCount(present)} again that {present === 1 ? 'is' : 'are'} already there
        </Checkbox>
      )}
      {rejected.length > 0 && (
        <Report title={`${count(rejected.length, 'entry', 'entries')} cannot be imported`}>
          {rejected.map(({ line, reason }) => (
            <li key={line}>
              Line {line}: {reason}.
            </li>
          ))}
        </Report>
      )}
      {warned.length > 0 && (
        <Report title={`${count(warned.length, 'entry', 'entries')} to look at`}>
          {warned.map(({ line, warnings }) => (
            <li key={line}>
              Line {line}: {warnings.join(' ')}
            </li>
          ))}
        </Report>
      )}
      {extraColumns.length > 0 && (
        <p className="text-sm text-ink-muted">
          Kept as hidden custom fields: {extraColumns.join(', ')}.
        </p>
      )}
      {candidates.length > 0 && (
        <div className="max-h-80 overflow-auto rounded-lg border border-line">
          <table className="w-full text-left text-sm">
            <caption className="sr-only">Entries of the file, without passwords</caption>
            <thead className="sticky top-0 bg-surface text-xs text-ink-muted">
              <tr>
                {['Name', 'Username', 'Folder', ''].map((label) => (
                  <th key={label} scope="col" className="px-3 py-2 font-medium">
                    {label || <span className="sr-only">State</span>}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {candidates.slice(0, PREVIEW_ROWS).map(({ line, draft, folder, isPresent }) => (
                <tr key={line} className={cn(isPresent && !withPresent && 'text-ink-muted')}>
                  <td className="max-w-40 truncate px-3 py-1.5">{draft.title}</td>
                  <td className="max-w-40 truncate px-3 py-1.5">
                    {draft.values['username'] ?? draft.values['email']}
                  </td>
                  <td className="max-w-32 truncate px-3 py-1.5">{folder.join(' / ')}</td>
                  <td className="px-3 py-1.5 whitespace-nowrap">
                    {isPresent ? 'Already there' : ''}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {candidates.length > PREVIEW_ROWS && (
        <p className="text-sm text-ink-muted">Only the first {PREVIEW_ROWS} are shown here.</p>
      )}
      {error && (
        <Notice tone="bad">
          {error} Some items may be saved already. Choose the file again: what is there is left out.
        </Notice>
      )}
      <div className="flex gap-2">
        <Button
          variant="primary"
          disabled={busy || chosen.length === 0}
          onClick={() => void run(save)}
        >
          {busy ? 'Encrypting and saving' : `Import ${itemCount(chosen.length)}`}
        </Button>
        <Button disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

function Report({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details className="rounded-md bg-warn-soft px-3 py-2 text-sm text-warn">
      <summary className="cursor-pointer font-medium">{title}</summary>
      <ul className="mt-2 max-h-48 overflow-y-auto">{children}</ul>
    </details>
  );
}

// ---------------------------------------------------------------- Backup

function Restore() {
  const { writable } = useVaultData();
  const [file, setFile] = useState<File>();
  const [password, setPassword] = useState('');
  const [backup, setBackup] = useState<OpenBackup>();
  const [result, setResult] = useState<string>();
  const { busy, error, run } = useAction();
  const reset = () => {
    setFile(undefined);
    setBackup(undefined);
    setPassword('');
  };
  const open = async () => {
    if (!file) return;
    setBackup(await openBackup(file, password));
    setPassword('');
  };
  return (
    <Block
      title="Restore a backup"
      text="Adds the content of an encrypted VaultX backup to this vault. Nothing is replaced or deleted, and items that are already there are left out."
    >
      <div className="flex flex-col items-start gap-4">
        {result && <Notice tone="good">{result}</Notice>}
        {!backup && (
          <ChooseFile
            label="Choose a backup"
            accept=".vaultx"
            disabled={busy || !writable}
            onChoose={(chosen) => {
              setResult(undefined);
              setFile(chosen);
            }}
          />
        )}
        {file && !backup && (
          <div className="w-full">
            <p className="mb-3 text-sm font-medium break-all">{file.name}</p>
            <Form
              busy={busy}
              error={error}
              submit="Open backup"
              busyText="Decrypting"
              onSubmit={() => void run(open)}
              secondary={<Button onClick={reset}>Cancel</Button>}
            >
              <PasswordField
                label="Password of the backup"
                autoComplete="off"
                required
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
            </Form>
          </div>
        )}
        {backup && (
          <RestorePreview
            backup={backup}
            onCancel={reset}
            onDone={(text) => {
              reset();
              setResult(text);
            }}
          />
        )}
      </div>
    </Block>
  );
}

function RestorePreview({
  backup,
  onCancel,
  onDone,
}: {
  backup: OpenBackup;
  onCancel: () => void;
  onDone: (text: string) => void;
}) {
  const key = useVaultKey();
  const queries = useQueryClient();
  const { store, items, folders, tags } = useVaultData();
  const [known] = useState({ items, folders, tags });
  const [withTrash, setWithTrash] = useState(false);
  const [progress, setProgress] = useState<number>();
  const { busy, error, run } = useAction();
  const { content } = backup;
  const plan = useMemo(() => planRestore(known, content, withTrash), [known, content, withTrash]);
  const trashed = content.items.filter((item) => item.trashed).length;

  const restore = async () => {
    const signal = new AbortController().signal;
    // Read again: a first attempt may have ended in the middle.
    const { edits, itemIds, added } = planRestore(store.snapshot(), content, withTrash);
    await store.save(edits);
    let fileCount = 0;
    if (content.files.length > 0) {
      const { files } = await readFiles(key, (await api.attachments()).attachments);
      const present = new Set(
        files.map((file) => JSON.stringify([file.itemId, file.name, file.size])),
      );
      let at = 0;
      for await (const { itemId: oldId, name, bytes } of backup.files()) {
        setProgress((at += 1) / content.files.length);
        const itemId = itemIds.get(oldId);
        if (!itemId || present.has(JSON.stringify([itemId, name, bytes.length]))) continue;
        await uploadFile(key, itemId, Object.assign(new Blob([bytes]), { name }), { signal });
        fileCount += 1;
      }
      await queries.invalidateQueries({ queryKey: ['account', 'attachments'] });
    }
    onDone(
      `${itemCount(added)} and ${count(fileCount, 'file', 'files')} restored from the backup.`,
    );
  };
  return (
    <div className="flex w-full flex-col gap-4 text-sm">
      <p>
        Backup of{' '}
        {new Date(content.createdAt).toLocaleString(undefined, {
          dateStyle: 'medium',
          timeStyle: 'short',
        })}
        .
      </p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
        {(
          [
            ['New items', plan.added],
            ['Already in the vault', plan.present],
            ['From the trash, left out', plan.trashed],
            ['Folders in the backup', content.folders.length],
            ['Files in the backup', content.files.length],
          ] as const
        ).map(([label, number]) => (
          <div key={label} className="contents">
            <dt className="text-ink-muted">{label}</dt>
            <dd className="tabular-nums">{number}</dd>
          </div>
        ))}
      </dl>
      {trashed > 0 && (
        <Checkbox checked={withTrash} onChange={(event) => setWithTrash(event.target.checked)}>
          Restore what was in the trash too, as normal items
        </Checkbox>
      )}
      {progress !== undefined && busy && (
        <progress aria-label="Files" max={1} value={progress} className="w-full" />
      )}
      {error && (
        <Notice tone="bad">
          {error} A part may be restored already. Try again: what is there is left out.
        </Notice>
      )}
      <div className="flex gap-2">
        <Button
          variant="primary"
          disabled={busy || (plan.edits.length === 0 && content.files.length === 0)}
          onClick={() => void run(restore)}
        >
          {busy ? 'Encrypting and saving' : 'Restore'}
        </Button>
        <Button disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
