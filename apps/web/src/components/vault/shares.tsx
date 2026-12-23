'use client';
import { useQuery } from '@tanstack/react-query';
import { Button, cn, EmptyState, Notice } from '@vaultx/ui';
import type { OwnShare } from '@vaultx/validation';
import { errorText } from '@vaultx/vault-client';
import { Link2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { shareTitles } from '@/lib/shares';
import { useVaultKey } from '@/lib/vault';
import { ConfirmButton } from './confirm';

const time = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const STATUS: Record<OwnShare['status'], string> = {
  active: 'Active',
  used: 'Used',
  expired: 'Expired',
  revoked: 'Revoked',
};

export function Shares() {
  const query = useQuery({
    queryKey: ['account', 'shares'],
    queryFn: () => api.shares(),
    retry: false,
  });
  if (query.error) {
    return (
      <div className="flex flex-col items-start gap-3">
        <Notice tone="bad">{errorText(query.error)}</Notice>
        <Button onClick={() => void query.refetch()}>Try again</Button>
      </div>
    );
  }
  if (!query.data) return <p className="text-sm text-ink-muted">Loading</p>;
  if (query.data.length === 0) {
    return (
      <div className="rounded-lg border border-line bg-surface">
        <EmptyState icon={Link2} title="No shared links">
          Open an item and choose Share to send a copy of it to somebody.
        </EmptyState>
      </div>
    );
  }
  return (
    <>
      <p className="mb-4 max-w-prose text-sm text-pretty text-ink-muted">
        Revoking deletes the copy on the server. What somebody has already opened cannot be taken
        back: change the password then. Links that have ended stay in this list for 30 days.
      </p>
      <ul className="divide-y divide-line rounded-lg border border-line bg-surface">
        {query.data.map((share) => (
          <Share key={share.id} share={share} onChange={() => query.refetch()} />
        ))}
      </ul>
    </>
  );
}

function Share({ share, onChange }: { share: OwnShare; onChange: () => Promise<unknown> }) {
  const key = useVaultKey();
  const [titles, setTitles] = useState<string[]>();
  useEffect(() => {
    let isActive = true;
    void shareTitles(key, share).then(
      (result) => isActive && setTitles(result ?? ['The names cannot be read']),
    );
    return () => {
      isActive = false;
    };
  }, [key, share]);
  const { status, accesses, expiresAt } = share;
  const rules = [
    share.oneTime ? 'can be opened once' : 'can be opened several times',
    share.hasPassword ? 'with a password' : 'without a password',
  ].join(', ');
  const name = titles?.join(', ') ?? '';
  return (
    <li className="flex flex-wrap items-start gap-3 px-4 py-3 text-sm">
      <div className="min-w-52 flex-1">
        <p className="font-medium break-words">{name || 'Opening'}</p>
        <p className="text-ink-muted">
          <span className={cn(status === 'active' && 'font-medium text-good')}>
            {STATUS[status]}
          </span>
          , {rules}. Created {time(share.createdAt)}.{' '}
          {expiresAt
            ? `${status === 'expired' ? 'Ended' : 'Ends'} ${time(expiresAt)}.`
            : 'No end date.'}
        </p>
        {accesses.length === 0 ? (
          <p className="text-ink-muted">Not opened yet.</p>
        ) : (
          <ul aria-label="Access" className="mt-1 text-ink-muted">
            {accesses.map(({ at, granted, network }, index) => (
              <li key={index}>
                {granted ? 'Opened' : 'Wrong password'} {time(at)}
                {network && ` from ${network}`}
              </li>
            ))}
          </ul>
        )}
      </div>
      {status === 'active' && (
        <ConfirmButton
          aria-label={`Revoke the link for ${name}`}
          title="Revoke this link?"
          text="The link stops working at once, and the copy on the server is deleted."
          confirm="Revoke link"
          onConfirm={async () => {
            await api.revokeShare(share.id);
            await onChange();
          }}
        >
          Revoke
        </ConfirmButton>
      )}
    </li>
  );
}
