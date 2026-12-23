'use client';
import { useQuery } from '@tanstack/react-query';
import type { Attachments } from '@vaultx/validation';
import { useEffect, useState } from 'react';
import { api } from './api';
import { readFiles, type VaultFile } from './files';
import { useVaultKey } from './vault';

/** The query keeps what the server sent. The decrypted names are only in this state. */
export function useFiles() {
  const key = useVaultKey();
  const query = useQuery({
    queryKey: ['account', 'attachments'],
    queryFn: () => api.attachments(),
    retry: false,
  });
  const { data, error, refetch } = query;
  const [opened, setOpened] = useState<{
    from: Attachments;
    files: VaultFile[];
    unreadable: number;
  }>();
  useEffect(() => {
    if (!data) return;
    let isActive = true;
    void readFiles(key, data.attachments).then((result) => {
      if (isActive) setOpened({ from: data, ...result });
    });
    return () => {
      isActive = false;
    };
  }, [data, key]);
  return { opened, error, reload: async () => void (await refetch()) };
}
