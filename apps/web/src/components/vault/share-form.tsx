'use client';
import {
  Button,
  type ButtonProps,
  Checkbox,
  Dialog,
  DialogContent,
  DialogTrigger,
  Notice,
  PasswordField,
  SelectField,
  TextField,
} from '@vaultx/ui';
import { MAX_SHARED_ITEMS, type SHARE_HOURS } from '@vaultx/validation';
import type { VaultItem } from '@vaultx/vault-client';
import { useQueryClient } from '@tanstack/react-query';
import { Share2 } from 'lucide-react';
import { useState } from 'react';
import { Form } from '@/components/account/form';
import { createShare, sharedItem } from '@/lib/shares';
import { useAction } from '@/lib/use-action';
import { useVaultKey } from '@/lib/vault';
import { CopyButton } from './copy-button';

type Hours = (typeof SHARE_HOURS)[number] | null;
const TIMES: readonly [string, string, Hours][] = [
  ['1', '1 hour', 1],
  ['24', '1 day', 24],
  ['168', '7 days', 168],
  ['720', '30 days', 720],
  ['none', 'Until I revoke it', null],
];

export function ShareButton({
  items,
  disabled,
  ...button
}: { items: VaultItem[] } & Omit<ButtonProps, 'onClick' | 'children'>) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button disabled={disabled || items.length === 0} {...button}>
          <Share2 aria-hidden />
          Share
        </Button>
      </DialogTrigger>
      <DialogContent
        label="Share a copy"
        className="max-h-[80vh] overflow-y-auto p-5"
        // The link is shown only once.
        onInteractOutside={(event) => event.preventDefault()}
      >
        <ShareForm items={items} onDone={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

function ShareForm({ items, onDone }: { items: VaultItem[]; onDone: () => void }) {
  const key = useVaultKey();
  const queries = useQueryClient();
  const [time, setTime] = useState('24');
  const [oneTime, setOneTime] = useState(true);
  const [password, setPassword] = useState('');
  const [withTotp, setWithTotp] = useState(false);
  const [link, setLink] = useState<string>();
  const { busy, error, setError, run } = useAction();
  const hasTotp = items.some(({ content }) => content.values['totp']);
  const names = items.map(({ content }) => content.title).join(', ');

  if (link) {
    return (
      <div className="flex flex-col gap-4">
        <p className="font-semibold">Your link is ready</p>
        <Notice tone="warn">
          Copy it now. It is not shown again, because the server does not know it. Whoever has the
          link{password && ' and the password'} can read the copy.
        </Notice>
        <div className="flex items-end gap-1">
          <div className="min-w-0 flex-1">
            <TextField label="Link" readOnly value={link} onFocus={(e) => e.target.select()} />
          </div>
          <CopyButton value={link} label="link" />
        </div>
        {password && (
          <p className="text-sm text-pretty text-ink-muted">
            Tell the password in another way than the link, for example by telephone.
          </p>
        )}
        <Button variant="primary" className="self-end" onClick={onDone}>
          Done
        </Button>
      </div>
    );
  }
  const create = async () => {
    if (items.length > MAX_SHARED_ITEMS) {
      setError(`One link can have up to ${MAX_SHARED_ITEMS} items.`);
      return;
    }
    const hours = TIMES.find(([value]) => value === time)?.[2] ?? null;
    const copies = items.map((item) => sharedItem(item, withTotp));
    setLink(await createShare(key, copies, { oneTime, hours, password }));
    await queries.invalidateQueries({ queryKey: ['account', 'shares'] });
  };
  return (
    <div>
      <p aria-hidden className="font-semibold">
        Share a copy
      </p>
      <p className="mt-1.5 mb-5 text-sm text-pretty text-ink-muted">
        {names}. The link opens a copy of what is saved now, with the passwords and notes. Later
        changes do not reach it, and files are not included.
      </p>
      <Form
        busy={busy}
        error={error}
        submit="Create link"
        busyText="Encrypting"
        onSubmit={() => void run(create)}
        secondary={<Button onClick={onDone}>Cancel</Button>}
      >
        <SelectField
          label="The link works for"
          options={TIMES.map(([value, text]) => [value, text] as const)}
          value={time}
          onChange={setTime}
        />
        <Checkbox checked={oneTime} onChange={(event) => setOneTime(event.target.checked)}>
          It can be opened only once
        </Checkbox>
        <PasswordField
          label="Password for the link (optional)"
          autoComplete="off"
          hint="Protects the copy if the link gets into the wrong hands."
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
        {hasTotp && (
          <Checkbox checked={withTotp} onChange={(event) => setWithTotp(event.target.checked)}>
            Include the key for one-time codes. The other person can then create codes for good.
          </Checkbox>
        )}
      </Form>
    </div>
  );
}
