'use client';
import { useQuery } from '@tanstack/react-query';
import { api } from './api';

export function useReadiness() {
  return useQuery({
    queryKey: ['readiness'],
    queryFn: () => api.readiness(),
    refetchInterval: 30_000,
    retry: false,
  });
}
