'use client';
import type { ReactNode } from 'react';
import type { Theme } from '@/lib/theme';
import { useSession } from '@/lib/vault';
import { SidebarNav } from './sidebar-nav';
import { TopBar } from './top-bar';
import { ItemPanelProvider } from './vault/item-panel';
import { StorageNotice } from './vault/storage-notice';

export function AppShell({ theme, children }: { theme: Theme; children: ReactNode }) {
  const { isAdmin } = useSession();
  return (
    <ItemPanelProvider>
      <div className="flex min-h-dvh">
        <a
          href="#main"
          className="sr-only z-50 rounded-md bg-accent px-3 py-2 text-white focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
        >
          Skip to content
        </a>
        <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 overflow-y-auto border-r border-line bg-surface md:block">
          <SidebarNav isAdmin={isAdmin} />
        </aside>
        <div className="flex min-w-0 flex-1 flex-col">
          <TopBar theme={theme} />
          <StorageNotice />
          <main
            id="main"
            tabIndex={-1}
            className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 outline-none sm:px-6"
          >
            {children}
          </main>
        </div>
      </div>
    </ItemPanelProvider>
  );
}
