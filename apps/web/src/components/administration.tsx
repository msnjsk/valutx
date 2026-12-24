'use client';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Button, cn, Notice, Panel } from '@vaultx/ui';
import type { AdminOverview } from '@vaultx/validation';
import { errorText, hasCode } from '@vaultx/vault-client';
import { ApiError } from '@vaultx/api-client';
import { useState } from 'react';
import { api } from '@/lib/api';
import { eventName } from '@/lib/event-names';
import { sizeText } from '@/lib/files';
import { Stats, UNKNOWN } from './vault/stats';

const time = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const size = (bytes: number | null) => (bytes === null ? UNKNOWN : sizeText(bytes));
const DAY_MS = 24 * 60 * 60 * 1000;
/** Names of the limits in the API. */
const LIMITS: Record<string, string> = {
  all: 'All requests, by network',
  parameters: 'Questions before sign-in, by network',
  'login-address': 'Sign-in, by network',
  'login-account': 'Sign-in, by account',
  'second-factor': 'Codes of the second factor',
  proof: 'Password before a sensitive change',
  'register-address': 'Registration, by network',
  'register-email': 'Registration, by email address',
  link: 'Links from mails, by network',
  recovery: 'Recovery key, by network',
  'breach-check': 'Check for leaked passwords',
  'share-address': 'Shared links, by network',
  'share-password': 'Password of a shared link',
  'find-contact': 'Search for an emergency contact',
  'emergency-request': 'Request for emergency access',
};

const problem = (error: Error) =>
  error instanceof ApiError && error.status === 403 && !hasCode(error, 'invalid_credentials')
    ? 'This page needs an account with the administrator role and two-factor authentication.'
    : errorText(error);

/** Numbers about the server. There is no way from here into a vault. */
export function Administration() {
  const { data, error, isPending } = useQuery({
    queryKey: ['account', 'admin', 'overview'],
    queryFn: () => api.adminOverview(),
    refetchInterval: 60_000,
    retry: false,
  });
  const [shown, setShown] = useState<'accounts' | 'events'>();
  if (error) return <Notice tone="bad">{problem(error)}</Notice>;
  if (isPending) return <p className="text-sm text-ink-muted">Loading</p>;
  return (
    <>
      <p className="mb-4 max-w-prose text-sm text-pretty text-ink-muted">
        About the server and its accounts. What is in a vault cannot be read here or anywhere else
        on the server.
      </p>
      <Stats
        values={[
          ['Accounts', data.accounts.total],
          ['With a second factor', data.accounts.withTwoFactor],
          ['Open sessions', data.accounts.openSessions],
          ['Files', data.files.count],
        ]}
      />
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Rows title="Health" rows={health(data)} />
        <Rows title="Settings" rows={settings(data)} />
        <Rows
          title="Events in the last 24 hours"
          empty="No events"
          rows={data.events.map(({ event, count }) => [eventName(event), String(count)])}
        />
        <Rows
          title="Requests refused in the last 24 hours"
          empty={data.refused ? 'No request was refused' : 'Not known while Redis is down'}
          rows={(data.refused ?? []).map(({ limit, count }) => [
            LIMITS[limit] ?? limit,
            String(count),
          ])}
        />
      </div>
      <p className="mt-6 mb-3 max-w-prose text-sm text-pretty text-ink-muted">
        The next two lists show email and network addresses. Every look at them is recorded.
      </p>
      <div className="mb-4 flex gap-2">
        <Button aria-pressed={shown === 'accounts'} onClick={() => setShown('accounts')}>
          Show accounts
        </Button>
        <Button aria-pressed={shown === 'events'} onClick={() => setShown('events')}>
          Show events
        </Button>
      </div>
      {shown === 'accounts' && <Accounts />}
      {shown === 'events' && <Events />}
    </>
  );
}

type Row = readonly [name: string, value: string, tone?: 'good' | 'bad' | undefined];

function health({ server, database, redis, files, lastBackup }: AdminOverview): Row[] {
  const up = (status: 'up' | 'down') => (status === 'up' ? 'Up' : 'Down');
  const tone = (isGood: boolean) => (isGood ? 'good' : 'bad');
  const { diskFreeBytes: free, diskTotalBytes: total } = files;
  const isOld = !lastBackup || Date.parse(server.time) - Date.parse(lastBackup.at) > 2 * DAY_MS;
  return [
    ['Version', `${server.version}, Node.js ${server.node}`],
    ['Running since', time(server.startedAt)],
    ['PostgreSQL', up(database.status), tone(database.status === 'up')],
    ['Redis', up(redis.status), tone(redis.status === 'up')],
    ['Size of the database', size(database.bytes)],
    ['Size of all files', size(files.bytes)],
    [
      'Free space for files',
      `${size(free)} of ${size(total)}`,
      free !== null && total !== null && free < total / 10 ? 'bad' : undefined,
    ],
    [
      'Last backup',
      lastBackup ? `${time(lastBackup.at)}, ${size(lastBackup.bytes)}` : 'None',
      tone(!isOld),
    ],
  ];
}

const STORAGE = { closed: 'Refused', test: 'Test data only', open: 'On' } as const;
function settings({ settings: now }: AdminOverview): Row[] {
  const on = (value: boolean) => (value ? 'On' : 'Off');
  return [
    ['Address', now.webOrigin],
    ['Saving vault items', STORAGE[now.vaultStorage]],
    ['New accounts', on(now.registration)],
    ['Mail', now.mail ? 'Set up' : 'Not set up', now.mail ? 'good' : 'bad'],
    ['Check for leaked passwords', on(now.breachCheck)],
    ['Requests per minute and network', String(now.requestsPerMinute)],
    ['Largest vault', `${now.vaultQuotaMb} MiB`],
    ['Largest file', `${now.fileMaxMb} MiB`],
    ['Files of one account', `${now.fileQuotaMb} MiB`],
  ];
}

function Rows({ title, rows, empty }: { title: string; rows: Row[]; empty?: string }) {
  return (
    <Panel title={title}>
      {rows.length === 0 && <p className="px-4 py-3 text-sm text-ink-muted">{empty}</p>}
      <dl className="divide-y divide-line text-sm">
        {rows.map(([name, value, tone]) => (
          <div key={name} className="flex justify-between gap-4 px-4 py-2.5">
            <dt className="text-ink-muted">{name}</dt>
            <dd
              className={cn(
                'min-w-0 text-right font-medium break-words',
                tone === 'good' && 'text-good',
                tone === 'bad' && 'text-bad',
              )}
            >
              {value}
            </dd>
          </div>
        ))}
      </dl>
    </Panel>
  );
}

function Table({ head, rows }: { head: string[]; rows: { id: string; cells: string[] }[] }) {
  return (
    <div className="overflow-x-auto rounded-lg border border-line bg-surface">
      <table className="w-full text-left text-sm">
        <thead>
          <tr className="border-b border-line text-ink-muted">
            {head.map((name) => (
              <th key={name} scope="col" className="px-4 py-2.5 font-medium whitespace-nowrap">
                {name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {rows.map(({ id, cells }) => (
            <tr key={id}>
              {cells.map((cell, index) => (
                <td key={index} className="px-4 py-2.5 whitespace-nowrap">
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// Each look is recorded on the server, so nothing is fetched again without a reason.
const ONCE = { retry: false, refetchOnWindowFocus: false, refetchOnReconnect: false } as const;

function Accounts() {
  const { data, error, isPending, hasNextPage, isFetchingNextPage, fetchNextPage } =
    useInfiniteQuery({
      queryKey: ['account', 'admin', 'accounts'],
      queryFn: ({ pageParam }) => api.adminAccounts(pageParam),
      initialPageParam: undefined as string | undefined,
      getNextPageParam: ({ next }) => next ?? undefined,
      ...ONCE,
    });
  if (error) return <Notice tone="bad">{problem(error)}</Notice>;
  if (isPending) return <p className="text-sm text-ink-muted">Loading</p>;
  const rows = data.pages.flatMap(({ accounts }) => accounts);
  return (
    <>
      <Table
        head={['Email', 'Role', 'Second factor', 'Items', 'Files', 'Last active', 'Created']}
        rows={rows.map((row) => ({
          id: row.id,
          cells: [
            row.email,
            row.isAdmin ? 'Administrator' : 'User',
            row.twoFactor ? 'On' : 'Off',
            String(row.items),
            sizeText(row.fileBytes),
            row.lastActiveAt ? time(row.lastActiveAt) : UNKNOWN,
            time(row.createdAt),
          ],
        }))}
      />
      {hasNextPage && (
        <Button className="mt-3" disabled={isFetchingNextPage} onClick={() => void fetchNextPage()}>
          Show more
        </Button>
      )}
    </>
  );
}

function Events() {
  const { data, error, isPending } = useQuery({
    queryKey: ['account', 'admin', 'events'],
    queryFn: () => api.adminEvents(),
    ...ONCE,
  });
  if (error) return <Notice tone="bad">{problem(error)}</Notice>;
  if (isPending) return <p className="text-sm text-ink-muted">Loading</p>;
  return (
    <Table
      head={['Time', 'Event', 'Account', 'Network address']}
      rows={data.map((row) => ({
        id: row.id,
        cells: [
          time(row.createdAt),
          eventName(row.event),
          row.email ?? 'Deleted account',
          row.ipAddress ?? UNKNOWN,
        ],
      }))}
    />
  );
}
