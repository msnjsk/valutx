import type { ReactNode } from 'react';
import type { Theme } from '@/lib/theme';
import { SidebarNav } from './sidebar-nav';
import { TopBar } from './top-bar';

export function AppShell({ theme, children }: { theme: Theme; children: ReactNode }) {
  return (
    <div className="flex min-h-dvh">
      <a
        href="#main"
        className="sr-only z-50 rounded-md bg-accent px-3 py-2 text-white focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
      >
        Skip to content
      </a>
      <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 overflow-y-auto border-r border-line bg-surface md:block">
        <SidebarNav />
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar theme={theme} />
        <p className="border-b border-line bg-warn-soft px-4 py-2 text-sm text-warn sm:px-6">
          Early build without an independent security review. Vault items cannot be saved yet.
        </p>
        <main
          id="main"
          tabIndex={-1}
          className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 outline-none sm:px-6"
        >
          {children}
        </main>
      </div>
    </div>
  );
}
