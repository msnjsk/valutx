import { EmptyState, Panel } from '@vaultx/ui';
import { Clock, ListPlus, ShieldCheck, Star } from 'lucide-react';
import { PageTitle } from '@/components/page-title';
import { ServerPanel } from '@/components/server-panel';

// No sample numbers: a password manager must not show health figures it did not compute.
const STATS = ['Saved items', 'Strong passwords', 'Weak passwords', 'Reused passwords'];

export default function DashboardPage() {
  return (
    <>
      <PageTitle>Vault</PageTitle>
      <dl className="mb-4 grid grid-cols-2 overflow-hidden rounded-lg border border-line bg-line gap-px lg:grid-cols-4">
        {STATS.map((label) => (
          <div key={label} className="flex flex-col-reverse bg-surface px-4 py-3">
            <dt className="text-sm text-ink-muted">{label}</dt>
            <dd className="text-2xl font-semibold text-ink-muted">
              <span aria-hidden>–</span>
              <span className="sr-only">Not available</span>
            </dd>
          </div>
        ))}
      </dl>
      <div className="grid gap-4 lg:grid-cols-3">
        <Panel title="Recently added" className="lg:col-span-2">
          <EmptyState icon={ListPlus} title="No items yet" className="py-10">
            New items will appear here, latest first.
          </EmptyState>
        </Panel>
        <ServerPanel />
        <Panel title="Recently used">
          <EmptyState icon={Clock} title="Nothing used yet" className="py-10" />
        </Panel>
        <Panel title="Favourites">
          <EmptyState icon={Star} title="No favourites" className="py-10" />
        </Panel>
        <Panel title="Recommendations">
          <EmptyState icon={ShieldCheck} title="Nothing to check yet" className="py-10" />
        </Panel>
      </div>
    </>
  );
}
