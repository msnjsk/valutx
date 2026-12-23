'use client';
import { Button, Dialog, DialogContent, Notice } from '@vaultx/ui';
import { type ReactNode, useState } from 'react';
import { LocalError } from '@vaultx/vault-client';
import { useAction } from '@/lib/use-action';
import { useVault } from '@/lib/vault';

/** Signs out, and asks first if changes on this device would be lost. */
export function useSignOut(): { signOut: () => void; busy: boolean; dialog: ReactNode } {
  const vault = useVault();
  const [open, setOpen] = useState(false);
  const { busy, error, run } = useAction();
  const signOut = () =>
    void run(async () => {
      try {
        await vault.signOut();
      } catch (failure) {
        if (!(failure instanceof LocalError) || failure.code !== 'unsent') throw failure;
        setOpen(true);
      }
    });
  const title = 'Sign out and lose changes?';
  const dialog = (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent label={title} className="p-5">
        <p aria-hidden className="font-semibold">
          {title}
        </p>
        <p className="mt-1.5 mb-5 text-sm text-pretty text-ink-muted">
          Some changes were made without a connection and are only on this device. Signing out
          deletes them. To keep them, unlock the vault while the server can be reached, then sign
          out.
        </p>
        {error && (
          <div className="mb-4">
            <Notice tone="bad">{error}</Notice>
          </div>
        )}
        <div className="flex justify-end gap-2">
          <Button onClick={() => setOpen(false)}>Stay signed in</Button>
          <Button
            variant="danger"
            disabled={busy}
            onClick={() => void run(() => vault.signOut({ discard: true }))}
          >
            Sign out and delete
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
  return { signOut, busy, dialog };
}
