'use client';
import { useQuery } from '@tanstack/react-query';
import { createApiClient } from '@vaultx/api-client';

const api = createApiClient({ baseUrl: '/api/v1' });

export function useReadiness() {
  return useQuery({
    queryKey: ['readiness'],
    queryFn: () => api.readiness(),
    refetchInterval: 30_000,
    retry: false,
  });
}
