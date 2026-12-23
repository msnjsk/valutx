'use client';
import { useSession } from '@/lib/vault';

const TEXT = {
  closed: 'Early build without an independent security review. Vault items cannot be saved yet.',
  test: 'Development build without an independent security review. Save test data only, no real passwords.',
};

export function StorageNotice() {
  const { vaultStorage } = useSession();
  if (vaultStorage === 'open') return null;
  return (
    <p className="border-b border-line bg-warn-soft px-4 py-2 text-sm text-warn sm:px-6">
      {TEXT[vaultStorage]}
    </p>
  );
}
