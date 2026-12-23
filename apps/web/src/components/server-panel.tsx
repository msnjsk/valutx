'use client';
import { cn, Panel } from '@vaultx/ui';
import { useReadiness } from '@/lib/use-readiness';

export function ServerPanel() {
  const { data, isPending } = useReadiness();
  const unreachable = isPending ? 'Checking' : 'Unreachable';
  const rows = [
    ['API', data ? `Up, version ${data.version}` : unreachable, Boolean(data)],
    [
      'PostgreSQL',
      data ? (data.checks.database === 'up' ? 'Up' : 'Down') : 'Unknown',
      data?.checks.database === 'up',
    ],
    [
      'Redis',
      data ? (data.checks.redis === 'up' ? 'Up' : 'Down') : 'Unknown',
      data?.checks.redis === 'up',
    ],
  ] as const;
  return (
    <Panel title="Server">
      <dl className="divide-y divide-line text-sm">
        {rows.map(([name, value, good]) => (
          <div key={name} className="flex justify-between gap-4 px-4 py-2.5">
            <dt className="text-ink-muted">{name}</dt>
            <dd className={cn('font-medium', good ? 'text-good' : data && 'text-bad')}>{value}</dd>
          </div>
        ))}
      </dl>
    </Panel>
  );
}
