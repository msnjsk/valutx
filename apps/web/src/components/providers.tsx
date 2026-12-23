'use client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { TooltipProvider } from '@vaultx/ui';
import { type ReactNode, useState } from 'react';
import { VaultProvider } from '@/lib/vault';

export function Providers({ children }: { children: ReactNode }) {
  // In memory only. Do not add a persister: query data will include vault content.
  const [client] = useState(() => new QueryClient());
  return (
    <QueryClientProvider client={client}>
      <TooltipProvider delayDuration={300}>
        <VaultProvider>{children}</VaultProvider>
      </TooltipProvider>
    </QueryClientProvider>
  );
}
