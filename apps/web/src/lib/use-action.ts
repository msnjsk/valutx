'use client';
import { useCallback, useState } from 'react';
import { errorText } from '@vaultx/vault-client';

/**
 * Runs one request at a time and keeps its error text. Not React Query's useMutation: that keeps
 * the arguments, which here are passwords.
 */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const run = useCallback(async (action: () => Promise<void>) => {
    setBusy(true);
    setError(undefined);
    try {
      await action();
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, error, setError, run };
}
