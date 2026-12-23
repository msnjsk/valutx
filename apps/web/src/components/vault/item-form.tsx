'use client';
import { CryptoError, readTotpKey } from '@vaultx/crypto';
import {
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogTrigger,
  PasswordField,
  SelectField,
  TextArea,
  TextField,
} from '@vaultx/ui';
import {
  ITEM_FIELDS,
  type ItemField,
  MAX_FIELD_LENGTH,
  MAX_NAME_LENGTH,
  MAX_NOTES_LENGTH,
} from '@vaultx/validation';
import { Plus, Trash2, WandSparkles } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Form } from '@/components/account/form';
import { hasCode } from '@/lib/errors';
import { byName, changeItem, folderTree } from '@/lib/items';
import { useAction } from '@/lib/use-action';
import { useVaultData } from '@/lib/vault-data';
import type { ItemDraft, VaultItem } from '@/lib/vault-store';
import { ratePassword, type Rating } from '@/lib/words';
import { Generator } from './generator';

/** The browser's own password manager must not offer to store what is typed here. */
const PRIVATE = { autoComplete: 'off', spellCheck: false, autoCapitalize: 'none' } as const;

export function ItemForm({
  item,
  initial,
  onSaved,
  onCancel,
}: {
  item?: VaultItem;
  initial: ItemDraft;
  onSaved: (id: string) => void;
  onCancel: () => void;
}) {
  const { store, folders, tags, writable } = useVaultData();
  const [draft, setDraft] = useState(initial);
  // The version that the user saw when the form opened, not a newer one from another device.
  const original = useRef(item);
  const { busy, error, setError, run } = useAction();
  const change = (patch: Partial<ItemDraft>) => setDraft((current) => ({ ...current, ...patch }));
  const setValue = (key: string, value: string) =>
    setDraft(({ values, ...rest }) => {
      // Empty fields are left out of the item.
      const others = Object.entries(values).filter(([name]) => name !== key);
      return { ...rest, values: Object.fromEntries(value ? [...others, [key, value]] : others) };
    });

  const save = async () => {
    const totp = draft.values['totp'];
    if (totp) {
      try {
        readTotpKey(totp);
      } catch (failure) {
        if (!(failure instanceof CryptoError)) throw failure;
        setError('The one-time code key is not valid. Copy the key or the otpauth address again.');
        return;
      }
    }
    const content = {
      ...draft,
      customFields: draft.customFields.filter(({ label, value }) => label.trim() || value),
    };
    const id = item?.id ?? crypto.randomUUID();
    try {
      await store.save([
        original.current
          ? changeItem(original.current, content)
          : { op: 'put-item', id, basedOn: 0, content },
      ]);
    } catch (failure) {
      if (!item || !hasCode(failure, 'outdated')) throw failure;
      setError(
        'This item was changed in another place while you were editing. Copy what you need from this form, cancel, and edit the new version.',
      );
      return;
    }
    onSaved(id);
  };

  return (
    <Form
      busy={busy}
      error={error}
      submit="Save"
      busyText="Saving"
      disabled={!writable}
      // `run` clears the error first, so an error set in `save` stays.
      onSubmit={() => void run(save)}
      secondary={<Button onClick={onCancel}>Cancel</Button>}
    >
      <TextField
        label="Name"
        required
        autoFocus
        autoComplete="off"
        maxLength={MAX_NAME_LENGTH}
        value={draft.title}
        onChange={(event) => change({ title: event.target.value })}
      />
      {ITEM_FIELDS[draft.type].map((field) => (
        <ValueField
          key={field.key}
          field={field}
          value={draft.values[field.key] ?? ''}
          onChange={(value) => setValue(field.key, value)}
        />
      ))}
      <TextArea
        label={draft.type === 'secure-note' ? 'Note' : 'Notes'}
        rows={draft.type === 'secure-note' ? 10 : 3}
        maxLength={MAX_NOTES_LENGTH}
        value={draft.notes}
        onChange={(event) => change({ notes: event.target.value })}
      />
      <CustomFields
        fields={draft.customFields}
        onChange={(customFields) => change({ customFields })}
      />
      <SelectField
        label="Folder"
        value={draft.folderId && folders.has(draft.folderId) ? draft.folderId : ''}
        onChange={(folderId) => change({ folderId: folderId || null })}
        options={[
          ['', 'No folder'],
          ...folderTree(folders).map(({ folder, path }) => [folder.id, path] as const),
        ]}
      />
      {tags.size > 0 && (
        <fieldset>
          <legend className="mb-1.5 text-sm font-medium">Tags</legend>
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            {[...tags.values()]
              .sort((a, b) => byName(a.content.name, b.content.name))
              .map(({ id, content }) => (
                <Checkbox
                  key={id}
                  checked={draft.tagIds.includes(id)}
                  onChange={(event) =>
                    change({
                      tagIds: event.target.checked
                        ? [...draft.tagIds, id]
                        : draft.tagIds.filter((other) => other !== id),
                    })
                  }
                >
                  {content.name}
                </Checkbox>
              ))}
          </div>
        </fieldset>
      )}
      <Checkbox
        checked={draft.favourite}
        onChange={(event) => change({ favourite: event.target.checked })}
      >
        Favourite
      </Checkbox>
    </Form>
  );
}

function ValueField({
  field,
  value,
  onChange,
}: {
  field: ItemField;
  value: string;
  onChange: (value: string) => void;
}) {
  const { label, kind, options } = field;
  const common = {
    label,
    value,
    maxLength: MAX_FIELD_LENGTH,
    onChange: (event: { target: { value: string } }) => onChange(event.target.value),
  };
  if (options) {
    const all = value && !options.includes(value) ? [value, ...options] : options;
    return (
      <SelectField
        label={label}
        value={value}
        onChange={onChange}
        options={[['', 'Not set'], ...all.map((option) => [option, option] as const)]}
      />
    );
  }
  switch (kind) {
    case 'password':
      return <NewPassword label={label} value={value} onChange={onChange} />;
    case 'secret':
      return <PasswordField {...PRIVATE} {...common} secretName={label.toLowerCase()} />;
    case 'totp':
      return (
        <PasswordField
          {...PRIVATE}
          {...common}
          secretName="one-time code key"
          hint="The key that the website shows when you turn on two-factor authentication. Kept here, it is in the same place as the password; an authenticator app on another device is safer."
        />
      );
    case 'multiline':
      return <TextArea {...common} rows={3} />;
    case 'date':
      return <TextField {...common} type="date" />;
    case 'url':
    case 'email':
      return <TextField {...PRIVATE} {...common} inputMode={kind} />;
    default:
      return <TextField {...PRIVATE} {...common} />;
  }
}

function NewPassword({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [rating, setRating] = useState<Rating>();
  useEffect(() => {
    let current = true;
    if (!value) setRating(undefined);
    else void ratePassword(value).then((result) => current && setRating(result));
    return () => {
      current = false;
    };
  }, [value]);
  return (
    <div className="flex items-start gap-2">
      <div className="min-w-0 flex-1">
        <PasswordField
          {...PRIVATE}
          autoComplete="new-password"
          label={label}
          maxLength={MAX_FIELD_LENGTH}
          hint={value && rating ? `${rating} against guessing.` : undefined}
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
      </div>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogTrigger asChild>
          <Button aria-label="Generate password" className="mt-6.5 h-10">
            <WandSparkles aria-hidden />
            <span className="max-sm:hidden">Generate</span>
          </Button>
        </DialogTrigger>
        <DialogContent label="Generate password" className="max-h-[80vh] overflow-y-auto p-5">
          <Generator
            onUse={(password) => {
              onChange(password);
              setOpen(false);
            }}
          />
        </DialogContent>
      </Dialog>
    </div>
  );
}

function CustomFields({
  fields,
  onChange,
}: {
  fields: ItemDraft['customFields'];
  onChange: (fields: ItemDraft['customFields']) => void;
}) {
  const update = (index: number, patch: Partial<ItemDraft['customFields'][number]>) =>
    onChange(fields.map((field, at) => (at === index ? { ...field, ...patch } : field)));
  return (
    <fieldset className="flex flex-col items-start gap-3">
      <legend className="sr-only">Custom fields</legend>
      {fields.map((field, index) => {
        const Value = field.hidden ? PasswordField : TextField;
        const name = field.label || `Field ${index + 1}`;
        return (
          <div key={index} className="w-full rounded-md border border-line p-3">
            <div className="flex flex-col gap-3">
              <TextField
                label="Field name"
                required
                autoComplete="off"
                maxLength={MAX_NAME_LENGTH}
                value={field.label}
                onChange={(event) => update(index, { label: event.target.value })}
              />
              <Value
                {...PRIVATE}
                label="Value"
                {...(field.hidden ? { secretName: name } : {})}
                maxLength={MAX_FIELD_LENGTH}
                value={field.value}
                onChange={(event) => update(index, { value: event.target.value })}
              />
              <div className="flex items-center justify-between">
                <Checkbox
                  checked={field.hidden}
                  onChange={(event) => update(index, { hidden: event.target.checked })}
                >
                  Hide the value
                </Checkbox>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Remove ${name}`}
                  onClick={() => onChange(fields.filter((_, at) => at !== index))}
                >
                  <Trash2 aria-hidden />
                </Button>
              </div>
            </div>
          </div>
        );
      })}
      {fields.length < 50 && (
        <Button onClick={() => onChange([...fields, { label: '', value: '', hidden: false }])}>
          <Plus aria-hidden />
          Add field
        </Button>
      )}
    </fieldset>
  );
}
