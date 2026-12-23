'use client';
import { currentTotpCode } from '@vaultx/crypto';
import { Button, Notice, Tooltip } from '@vaultx/ui';
import { isHidden, ITEM_FIELDS, passwordFieldOf } from '@vaultx/validation';
import {
  CopyPlus,
  ExternalLink,
  Eye,
  EyeOff,
  History,
  Pencil,
  RotateCcw,
  Star,
  Trash2,
} from 'lucide-react';
import { type ReactNode, useCallback, useEffect, useState } from 'react';
import { ADVICE } from '@/lib/advice';
import { api } from '@/lib/api';
import { draftOf, folderName, patchItem, typeLabel, webAddress } from '@/lib/items';
import { without } from '@/lib/pending';
import { useAction } from '@/lib/use-action';
import { useVaultData } from '@/lib/vault-data';
import { useVaultHealth } from '@/lib/vault-health';
import type { HistoryEntry, VaultItem } from '@/lib/vault-store';
import { ConfirmButton } from './confirm';
import { CopyButton } from './copy-button';

export const dateTime = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

export function ItemView({
  item,
  onEdit,
  onShow,
}: {
  item: VaultItem;
  onEdit: () => void;
  onShow: (id: string) => void;
}) {
  const { store, folders, tags, writable } = useVaultData();
  const { report } = useVaultHealth();
  const { busy, error, run } = useAction();
  const { content, trashedAt } = item;
  const problems = report?.byItem.get(item.id) ?? [];
  const act = (action: () => Promise<void>) => () => void run(action);
  const tagNames = content.tagIds.flatMap((id) => tags.get(id)?.content.name ?? []);
  const folder = folderName(folders, content.folderId);
  const off = busy || !writable;

  const duplicate = async () => {
    const id = crypto.randomUUID();
    const title = `${content.title.slice(0, 190)} (copy)`;
    const copy = { ...without(draftOf(item), 'conflictOf'), title, favourite: false };
    await store.save([{ op: 'put-item', id, basedOn: 0, content: copy }]);
    onShow(id);
  };

  return (
    <div className="flex flex-col gap-5">
      {trashedAt ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="primary"
            disabled={off}
            onClick={act(() => store.save([{ op: 'restore-item', id: item.id }]))}
          >
            <RotateCcw aria-hidden />
            Restore
          </Button>
          <ConfirmButton
            variant="danger"
            disabled={off}
            title="Delete this item for good?"
            text={`“${content.title}” and its password history are removed from the server. This cannot be undone.`}
            confirm="Delete for good"
            onConfirm={() => store.save([{ op: 'purge-item', id: item.id }])}
          >
            Delete for good
          </ConfirmButton>
          <p className="w-full text-sm text-ink-muted">In the trash since {dateTime(trashedAt)}.</p>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="primary" disabled={off} onClick={onEdit}>
            <Pencil aria-hidden />
            Edit
          </Button>
          <Button
            disabled={off}
            aria-pressed={content.favourite}
            onClick={act(() => store.save([patchItem(item, { favourite: !content.favourite })]))}
          >
            <Star aria-hidden className={content.favourite ? 'fill-current text-warn' : ''} />
            Favourite
          </Button>
          <Button disabled={off} onClick={act(duplicate)}>
            <CopyPlus aria-hidden />
            Duplicate
          </Button>
          <Button
            disabled={off}
            onClick={act(() => store.save([{ op: 'trash-item', id: item.id }]))}
          >
            <Trash2 aria-hidden />
            Move to trash
          </Button>
        </div>
      )}
      {error && <Notice tone="bad">{error}</Notice>}

      {problems.length > 0 && (
        <Notice tone="warn">
          {problems.map((problem) => (
            <span key={problem} className="block">
              {ADVICE[problem].onItem}
            </span>
          ))}
        </Notice>
      )}

      <dl className="divide-y divide-line rounded-lg border border-line">
        {ITEM_FIELDS[content.type].map((field) => {
          const value = content.values[field.key];
          if (!value) return null;
          if (field.kind === 'totp') return <OneTimeCode key={field.key} secret={value} />;
          const link = field.kind === 'url' ? webAddress(value) : undefined;
          return (
            <Value key={field.key} label={field.label} value={value} hidden={isHidden(field)}>
              {link && (
                <Tooltip content="Open in a new tab">
                  <a
                    href={link.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`Open ${link.hostname}`}
                    className="flex size-9 items-center justify-center rounded-md text-ink-muted hover:bg-hover hover:text-ink"
                  >
                    <ExternalLink aria-hidden className="size-4" />
                  </a>
                </Tooltip>
              )}
            </Value>
          );
        })}
        {content.customFields.map(({ label, value, hidden }, index) => (
          <Value key={index} label={label} value={value} hidden={hidden} />
        ))}
        {content.notes && (
          <Value
            label={content.type === 'secure-note' ? 'Note' : 'Notes'}
            value={content.notes}
            hidden={false}
          />
        )}
        <Row label="Category">{typeLabel(content.type)}</Row>
        <Row label="Folder">{folder || 'No folder'}</Row>
        {tagNames.length > 0 && <Row label="Tags">{tagNames.join(', ')}</Row>}
      </dl>
      {passwordFieldOf(content.type) && <PasswordHistory item={item} />}
      <p className="text-sm text-ink-muted">
        Created {dateTime(item.createdAt)}. Last updated {dateTime(content.modifiedAt)}.
        {content.passwordChangedAt &&
          ` Password last changed ${dateTime(content.passwordChangedAt)}.`}
      </p>
    </div>
  );
}

function Row({
  label,
  children,
  actions,
}: {
  label: string;
  children: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="flex items-start gap-2 py-2 pr-2 pl-4">
      <div className="min-w-0 flex-1 py-0.5">
        <dt className="text-xs text-ink-muted">{label}</dt>
        <dd className="text-sm break-words whitespace-pre-wrap">{children}</dd>
      </div>
      {actions && <dd className="flex shrink-0">{actions}</dd>}
    </div>
  );
}

function RevealButton({
  label,
  visible,
  onChange,
}: {
  label: string;
  visible: boolean;
  onChange: (visible: boolean) => void;
}) {
  const Icon = visible ? EyeOff : Eye;
  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label={`${visible ? 'Hide' : 'Show'} ${label}`}
      aria-pressed={visible}
      onClick={() => onChange(!visible)}
    >
      <Icon aria-hidden />
    </Button>
  );
}
/** Always the same length, so that it does not show how long the value is. */
const Dots = () => (
  <>
    <span aria-hidden>••••••••••</span>
    <span className="sr-only">Hidden</span>
  </>
);

function Value({
  label,
  value,
  hidden,
  children,
}: {
  label: string;
  value: string;
  hidden: boolean;
  children?: ReactNode;
}) {
  const [visible, setVisible] = useState(false);
  const name = label.toLowerCase();
  return (
    <Row
      label={label}
      actions={
        <>
          {children}
          {hidden && <RevealButton label={name} visible={visible} onChange={setVisible} />}
          <CopyButton value={value} label={name} />
        </>
      }
    >
      {!hidden ? value : visible ? <span className="font-mono break-all">{value}</span> : <Dots />}
    </Row>
  );
}

function OneTimeCode({ secret }: { secret: string }) {
  const [current, setCurrent] = useState<{ code: string; secondsLeft: number }>();
  useEffect(() => {
    let active = true;
    const update = () =>
      currentTotpCode(secret).then(
        (next) => active && setCurrent(next),
        () => active && setCurrent(undefined),
      );
    void update();
    const timer = setInterval(() => void update(), 1000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [secret]);
  if (!current) return <Row label="One-time code">The key cannot be read.</Row>;
  const { code, secondsLeft } = current;
  const half = Math.ceil(code.length / 2);
  return (
    <Row label="One-time code" actions={<CopyButton value={code} label="one-time code" />}>
      <span className="font-mono text-base">
        {code.slice(0, half)} {code.slice(half)}
      </span>
      <span className="ml-3 text-ink-muted tabular-nums">{secondsLeft} s</span>
    </Row>
  );
}

function PasswordHistory({ item }: { item: VaultItem }) {
  const { store, writable } = useVaultData();
  const [open, setOpen] = useState(false);
  const [history, setHistory] = useState<{ entries: HistoryEntry[]; unreadable: number }>();
  const { busy, error, run } = useAction();
  const { id, revision } = item;
  const load = useCallback(async () => setHistory(await store.history(id)), [store, id]);
  useEffect(() => {
    // Again after each change of the item, which can add an entry.
    if (open) void run(load);
  }, [open, load, run, revision]);

  if (!open) {
    return (
      <Button className="self-start" onClick={() => setOpen(true)}>
        <History aria-hidden />
        Show password history
      </Button>
    );
  }
  const forget = async (entry?: string) => {
    await api.forgetPasswords(id, entry);
    await load();
  };
  const restore = (password: string) => {
    const field = passwordFieldOf(item.content.type);
    if (!field) return;
    const values = { ...item.content.values, [field]: password };
    void run(() => store.save([patchItem(item, { values })]));
  };
  return (
    <section aria-label="Password history" className="flex flex-col gap-3">
      <h3 className="text-sm font-semibold">Password history</h3>
      {error && <Notice tone="bad">{error}</Notice>}
      {history?.unreadable ? (
        <Notice tone="warn">Entries that could not be opened: {history.unreadable}.</Notice>
      ) : null}
      {history?.entries.length === 0 && (
        <p className="text-sm text-ink-muted">No earlier passwords.</p>
      )}
      {history && history.entries.length > 0 && (
        <>
          <ul className="divide-y divide-line rounded-lg border border-line">
            {history.entries.map((entry) => (
              <OldPassword key={entry.id} entry={entry}>
                {!item.trashedAt && (
                  <Button
                    variant="ghost"
                    disabled={busy || !writable}
                    onClick={() => restore(entry.password)}
                  >
                    Use again
                  </Button>
                )}
                <Button
                  variant="ghost"
                  size="icon"
                  disabled={busy}
                  aria-label="Delete this entry"
                  onClick={() => void run(() => forget(entry.id))}
                >
                  <Trash2 aria-hidden />
                </Button>
              </OldPassword>
            ))}
          </ul>
          <ConfirmButton
            className="self-start"
            title="Delete the password history?"
            text={`All earlier passwords of “${item.content.title}” are removed from the server. The current password stays. This cannot be undone.`}
            confirm="Delete history"
            onConfirm={() => forget()}
          >
            Delete history
          </ConfirmButton>
        </>
      )}
    </section>
  );
}

function OldPassword({ entry, children }: { entry: HistoryEntry; children: ReactNode }) {
  const [visible, setVisible] = useState(false);
  return (
    <li className="flex flex-wrap items-center gap-x-2 py-2 pr-2 pl-4">
      <div className="min-w-32 flex-1">
        <p className="font-mono text-sm break-all">{visible ? entry.password : <Dots />}</p>
        <p className="text-xs text-ink-muted">Until {dateTime(entry.replacedAt)}</p>
      </div>
      <div className="flex">
        <RevealButton label="earlier password" visible={visible} onChange={setVisible} />
        <CopyButton value={entry.password} label="earlier password" />
        {children}
      </div>
    </li>
  );
}
