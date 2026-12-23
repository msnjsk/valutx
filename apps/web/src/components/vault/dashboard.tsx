'use client';
import { EmptyState, Panel } from '@vaultx/ui';
import { Clock, ListPlus, type LucideIcon, Star } from 'lucide-react';
import { ServerPanel } from '@/components/server-panel';
import { countOf } from '@/lib/health';
import { accountOf, SORTS, typeLabel, type VaultItem, websiteOf } from '@vaultx/vault-client';
import { typeIcon } from '@/lib/navigation';
import { useVaultData } from '@/lib/vault-data';
import { useVaultHealth } from '@/lib/vault-health';
import { WhenLoaded } from './data-notice';
import { useItemPanel } from './item-panel';
import { Recommendations } from './recommendations';
import { Stats, UNKNOWN } from './stats';

const SHOWN = 6;

export function Dashboard() {
  const { items } = useVaultData();
  const { report } = useVaultHealth();
  const live = [...items.values()].filter(({ trashedAt }) => !trashedAt);
  const stats = [
    ['Saved items', live.length],
    ['Security score', report?.score ?? UNKNOWN],
    ['Weak passwords', report ? countOf(report, 'weak') : UNKNOWN],
    ['Reused passwords', report ? countOf(report, 'reused') : UNKNOWN],
  ] as const;
  return (
    <WhenLoaded>
      <Stats values={stats} />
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
        <Recommendations limit={5} />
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
