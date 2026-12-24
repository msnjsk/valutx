'use client';
import { cn, Logo } from '@vaultx/ui';
import { usePathname } from 'next/navigation';
import { VaultLink } from '@/lib/navigate';
import { ADMIN_ITEM, NAV_GROUPS } from '@/lib/navigation';

export function SidebarNav({
  isAdmin = false,
  onNavigate,
}: {
  isAdmin?: boolean;
  onNavigate?: () => void;
}) {
  const groups = isAdmin ? [...NAV_GROUPS, { label: 'Server', items: [ADMIN_ITEM] }] : NAV_GROUPS;
  const pathname = usePathname();
  const isActive = (href: string) =>
    href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(`${href}/`);

  return (
    <nav aria-label="Main" className="px-3 pb-6">
      <VaultLink
        href="/"
        onClick={() => onNavigate?.()}
        className="mb-2 flex h-14 items-center gap-2.5 rounded-md px-2 text-base font-semibold tracking-tight"
      >
        <Logo />
        VaultX
      </VaultLink>
      {groups.map((group, index) => (
        <ul
          key={group.label}
          aria-label={group.label}
          className={cn('space-y-0.5 py-3', index > 0 && 'border-t border-line')}
        >
          {group.items.map(({ href, label, icon: Icon }) => {
            const active = isActive(href);
            return (
              <li key={href}>
                <VaultLink
                  href={href}
                  onClick={() => onNavigate?.()}
                  aria-current={active ? 'page' : undefined}
                  className={cn(
                    'flex h-8 items-center gap-2.5 rounded-md px-2 text-sm text-ink-muted transition-colors hover:bg-hover hover:text-ink',
                    active &&
                      'bg-accent-soft font-medium text-accent-ink hover:bg-accent-soft hover:text-accent-ink',
                  )}
                >
                  <Icon aria-hidden className="size-4 shrink-0" />
                  {label}
                </VaultLink>
              </li>
            );
          })}
        </ul>
      ))}
    </nav>
  );
}
