'use client';
import { EmptyState, Panel } from '@vaultx/ui';
import { ChevronRight, ShieldCheck } from 'lucide-react';
import { recommendations } from '@/lib/advice';
import { VaultLink } from '@/lib/navigate';
import { useSession } from '@/lib/vault';
import { useVaultHealth } from '@/lib/vault-health';

export function Recommendations({ limit, className }: { limit?: number; className?: string }) {
  const { report } = useVaultHealth();
  const session = useSession();
  const all = report ? recommendations(report, session) : undefined;
  return (
    <Panel title="Recommendations" {...(className ? { className } : {})}>
      {!all ? (
        <p role="status" className="px-4 py-3 text-sm text-ink-muted">
          Checking your passwords
        </p>
      ) : all.length === 0 ? (
        <EmptyState icon={ShieldCheck} title="Nothing to improve" className="py-10">
          Checked for weak, reused and old passwords, and for missing details.
        </EmptyState>
      ) : (
        <ul className="p-1.5">
          {all.slice(0, limit).map(({ id, title, text, href, count }) => (
            <li key={id}>
              <VaultLink
                href={href}
                className="flex items-start gap-2.5 rounded-md px-2.5 py-2 text-sm hover:bg-hover"
              >
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">
                    {title}
                    {count !== undefined && <span className="tabular-nums">: {count}</span>}
                  </span>
                  {!limit && <span className="block text-ink-muted">{text}</span>}
                </span>
                <ChevronRight aria-hidden className="mt-0.5 size-4 shrink-0 text-ink-muted" />
              </VaultLink>
            </li>
          ))}
          {limit && all.length > limit && (
            <li>
              <VaultLink
                href="/security"
                className="block rounded-md px-2.5 py-2 text-sm text-accent-ink hover:bg-hover"
              >
                Show all {all.length}
              </VaultLink>
            </li>
          )}
        </ul>
      )}
    </Panel>
  );
}
