import { cookies } from 'next/headers';
import type { ReactNode } from 'react';
import { AppShell } from '@/components/app-shell';
import { VaultGate } from '@/components/account/vault-gate';
import { parseTheme, THEME_COOKIE } from '@/lib/theme';

export default async function VaultLayout({ children }: { children: ReactNode }) {
  const theme = parseTheme((await cookies()).get(THEME_COOKIE)?.value);
  return (
    <VaultGate>
      <AppShell theme={theme}>{children}</AppShell>
    </VaultGate>
  );
}
