'use client';
import { cn, EmptyState } from '@vaultx/ui';
import { usePathname } from 'next/navigation';
import { type ComponentType, useEffect } from 'react';
import { VaultLink } from '@/lib/navigate';
import { findPage, type NavItem, SETTINGS_SECTIONS } from '@/lib/navigation';
import { Administration } from './administration';
import { PageTitle } from './page-title';
import { AccountSettings } from './settings/account-settings';
import { DeviceSettings, SessionSettings } from './settings/device-settings';
import { ExportSettings } from './settings/export-settings';
import { ImportSettings } from './settings/import-settings';
import { NotificationSettings } from './settings/notification-settings';
import { RecoverySettings } from './settings/recovery-settings';
import { SecuritySettings } from './settings/security-settings';
import { SyncSettings } from './settings/sync-settings';
import { Dashboard } from './vault/dashboard';
import { Folders } from './vault/folders';
import { Generator } from './vault/generator';
import { SectionItems } from './vault/section-items';
import { SecurityCentre } from './vault/security-centre';
import { Shares } from './vault/shares';

/** Every page behind the vault gate. All are part of one script, so none needs the server. */
export function VaultPage() {
  const page = findPage(usePathname());
  const title = page?.title ?? 'Page not found';
  useEffect(() => {
    document.title = title === 'Vault' ? 'VaultX' : `${title} | VaultX`;
  }, [title]);

  if (!page) {
    return (
      <>
        <PageTitle>{title}</PageTitle>
        <VaultLink href="/" className="font-medium text-accent-ink underline underline-offset-4">
          Go to the vault
        </VaultLink>
      </>
    );
  }
  if (page.kind === 'settings') return <SettingsPage slug={page.slug} />;
  return (
    <>
      <PageTitle>{title}</PageTitle>
      {page.kind === 'dashboard' ? <Dashboard /> : <Section section={page.section} />}
    </>
  );
}

function Section({ section }: { section: NavItem }) {
  if (section.listsItems) return <SectionItems section={section} />;
  switch (section.href) {
    case '/admin':
      return <Administration />;
    case '/folders':
      return <Folders />;
    case '/security':
      return <SecurityCentre />;
    case '/shares':
      return <Shares />;
    case '/generator':
      return (
        <div className="max-w-xl rounded-lg border border-line bg-surface p-5">
          <Generator />
        </div>
      );
    default:
      return (
        <div className="rounded-lg border border-line bg-surface">
          <EmptyState icon={section.icon} title={section.empty.title}>
            {section.empty.text}
          </EmptyState>
        </div>
      );
  }
}

type SettingsSlug = (typeof SETTINGS_SECTIONS)[number]['slug'];
/** Sections without an entry are not built yet. */
const SETTINGS: Partial<Record<SettingsSlug, ComponentType>> = {
  account: AccountSettings,
  security: SecuritySettings,
  devices: DeviceSettings,
  sessions: SessionSettings,
  sync: SyncSettings,
  recovery: RecoverySettings,
  export: ExportSettings,
  import: ImportSettings,
  notifications: NotificationSettings,
};

function SettingsPage({ slug }: { slug: SettingsSlug }) {
  const current = SETTINGS_SECTIONS.find((section) => section.slug === slug);
  if (!current) return null;
  const Content = SETTINGS[slug];
  return (
    <>
      <PageTitle>Settings</PageTitle>
      <div className="gap-8 md:flex">
        <nav aria-label="Settings" className="mb-5 md:w-44 md:shrink-0">
          <ul className="flex flex-wrap gap-0.5 md:flex-col">
            {SETTINGS_SECTIONS.map((section) => (
              <li key={section.slug}>
                <VaultLink
                  href={`/settings/${section.slug}`}
                  aria-current={section.slug === slug ? 'page' : undefined}
                  className={cn(
                    'block rounded-md px-2.5 py-1.5 text-sm text-ink-muted hover:bg-hover hover:text-ink',
                    section.slug === slug && 'bg-hover font-medium text-ink',
                  )}
                >
                  {section.label}
                </VaultLink>
              </li>
            ))}
          </ul>
        </nav>
        <section className="min-w-0 flex-1 rounded-lg border border-line bg-surface p-5">
          <h2 className="font-semibold">{current.label}</h2>
          <p className="mt-1 max-w-prose text-sm text-ink-muted">{current.text}</p>
          {Content ? (
            <div className="mt-5 border-t border-line pt-5">
              <Content />
            </div>
          ) : (
            <p className="mt-4 text-sm text-ink-muted">
              {slug === 'appearance'
                ? 'Change the theme with the theme button in the top bar.'
                : 'These settings are not available yet.'}
            </p>
          )}
        </section>
      </div>
    </>
  );
}
