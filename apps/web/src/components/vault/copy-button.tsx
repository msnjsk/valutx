'use client';
import { Button, Tooltip } from '@vaultx/ui';
import { Check, Copy, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { copySecret } from '@/lib/clipboard';
import { useVault } from '@/lib/vault';

export function CopyButton({ value, label }: { value: string; label: string }) {
  const { state } = useVault();
  // A shared item is also shown to people without an account.
  const clipboardClearSeconds =
    state.status === 'unlocked' ? state.session.clipboardClearSeconds : 30;
  const [result, setResult] = useState<'copied' | 'failed'>();
  useEffect(() => {
    if (!result) return;
    const timer = setTimeout(() => setResult(undefined), 2000);
    return () => clearTimeout(timer);
  }, [result]);
  const copy = () =>
    copySecret(value, clipboardClearSeconds).then(
      () => setResult('copied'),
      () => setResult('failed'),
    );
  const Icon = result === 'copied' ? Check : result === 'failed' ? X : Copy;
  const text = { copied: 'Copied', failed: 'The browser did not allow copying' };
  return (
    <>
      <Tooltip content={result ? text[result] : `Copy ${label}`}>
        <Button
          variant="ghost"
          size="icon"
          aria-label={`Copy ${label}`}
          onClick={() => void copy()}
        >
          <Icon aria-hidden />
        </Button>
      </Tooltip>
      <span role="status" className="sr-only">
        {result && text[result]}
      </span>
    </>
  );
}
