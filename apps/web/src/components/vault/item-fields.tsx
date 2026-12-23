'use client';
import { currentTotpCode } from '@vaultx/crypto';
import { Button, Tooltip } from '@vaultx/ui';
import { isHidden, ITEM_FIELDS, type SharedItem } from '@vaultx/validation';
import { webAddress } from '@vaultx/vault-client';
import { ExternalLink, Eye, EyeOff } from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import { CopyButton } from './copy-button';

/** The content of an item for a `dl`. Also for items that are not in the own vault. */
export function ItemFields({ item: content }: { item: Omit<SharedItem, 'title'> }) {
  return (
    <>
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
    </>
  );
}

export function Row({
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

export function RevealButton({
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
export const Dots = () => (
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
