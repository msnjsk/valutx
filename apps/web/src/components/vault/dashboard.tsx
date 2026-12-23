'use client';
import { EmptyState, Panel } from '@vaultx/ui';
import { Clock, ListPlus, type LucideIcon, ShieldCheck, Star } from 'lucide-react';
import { ServerPanel } from '@/components/server-panel';
import { accountOf, SORTS, typeIcon, typeLabel, websiteOf } from '@/lib/items';
import { useVaultData } from '@/lib/vault-data';
import type { VaultItem } from '@/lib/vault-store';
import { WhenLoaded } from './data-notice';
import { useItemPanel } from './item-panel';

const SHOWN = 6;

export function Dashboard() {
  const { items, folders } = useVaultData();
  const all = [...items.values()];
  const live = all.filter(({ trashedAt }) => !trashedAt);
  // Counted in the open vault. Password health belongs to the security centre, which comes later.
  const stats = [
    ['Saved items', live.length],
    ['Logins', live.filter(({ content }) => content.type === 'login').length],
    ['Folders', folders.size],
    ['In the trash', all.length - live.length],
  ] as const;
  return (
    <WhenLoaded>
      <dl className="mb-4 grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-line bg-line lg:grid-cols-4">
        {stats.map(([label, value]) => (
          <div key={label} className="flex flex-col-reverse bg-surface px-4 py-3">
            <dt className="text-sm text-ink-muted">{label}</dt>
            <dd className="text-2xl font-semibold tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="grid items-start gap-4 lg:grid-cols-3">
        <Items
          title="Recently added"
          className="lg:col-span-2"
          items={live.sort(SORTS.created.compare)}
          icon={ListPlus}
          empty="No items yet"
        />
        <ServerPanel />
        <Items
          title="Recently updated"
          items={[...live].sort(SORTS.changed.compare)}
          icon={Clock}
          empty="Nothing updated yet"
        />
        <Items
          title="Favourites"
          items={live.filter(({ content }) => content.favourite).sort(SORTS.name.compare)}
          icon={Star}
          empty="No favourites"
        />
        <Panel title="Recommendations">
          <EmptyState icon={ShieldCheck} title="Not available yet" className="py-10">
            Weak and reused passwords will be reported here.
          </EmptyState>
        </Panel>
      </div>
    </WhenLoaded>
  );
}

function Items({
  title,
  items,
  icon,
  empty,
  className = '',
}: {
  title: string;
  items: VaultItem[];
  icon: LucideIcon;
  empty: string;
  className?: string;
}) {
  const { show } = useItemPanel();
  return (
    <Panel title={title} className={className}>
      {items.length === 0 ? (
        <EmptyState icon={icon} title={empty} className="py-10" />
      ) : (
        <ul className="p-1.5">
          {items.slice(0, SHOWN).map((item) => {
            const Icon = typeIcon(item.content.type);
            return (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => show(item.id)}
                  className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-sm hover:bg-hover"
                >
                  {Icon && <Icon aria-hidden className="size-4 shrink-0 text-ink-muted" />}
                  <span className="min-w-0 flex-1 truncate font-medium">{item.content.title}</span>
                  <span className="max-w-1/2 truncate text-ink-muted">
                    {accountOf(item) || websiteOf(item) || typeLabel(item.content.type)}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}
