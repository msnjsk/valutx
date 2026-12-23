import { Button, Checkbox } from '@vaultx/ui';
import { useEffect, useState } from 'react';
import { askVault } from '../messages';
import { ALL_SITES, forgetAccount, permissionFor } from '../storage';
import { signOut } from './session';

export function Settings({
  server,
  email,
  onLeft,
}: {
  server: string;
  email: string | undefined;
  onLeft: () => void;
}) {
  const [watches, setWatches] = useState<boolean>();
  useEffect(() => {
    void chrome.permissions.contains({ origins: ALL_SITES }).then(setWatches);
  }, []);
  const change = async (on: boolean) => {
    if (on) {
      setWatches(await chrome.permissions.request({ origins: ALL_SITES }));
      return;
    }
    await chrome.permissions.remove({ origins: ALL_SITES });
    setWatches(await chrome.permissions.contains({ origins: ALL_SITES }));
  };
  const leave = async (forget: boolean) => {
    await signOut(server);
    await askVault({ type: 'lock' }).catch(() => undefined);
    if (forget) {
      await forgetAccount();
      await chrome.permissions
        .remove({ origins: [permissionFor(server), ...ALL_SITES] })
        .catch(() => false);
    }
    onLeft();
  };
  return (
    <div className="flex flex-col gap-4 text-sm">
      <div>
        <Checkbox
          checked={watches ?? false}
          disabled={watches === undefined}
          onChange={(event) => void change(event.target.checked)}
        >
          Notice logins on websites
        </Checkbox>
        <p className="mt-1 text-pretty text-ink-muted">
          Shows on the icon when there is a login for a page, and offers to save new ones. The
          browser asks you for access to all websites. Without it, VaultX sees a page only when you
          open this window there.
        </p>
      </div>
      <div>
        <p className="font-medium">Account</p>
        <p className="break-all text-ink-muted">{email}</p>
        <p className="break-all text-ink-muted">{server}</p>
      </div>
      <p className="text-pretty text-ink-muted">
        Times for locking and for emptying the clipboard are set in the web vault.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => void leave(false)}>Sign out</Button>
        <Button variant="ghost" onClick={() => void leave(true)}>
          Sign out and forget server
        </Button>
      </div>
    </div>
  );
}
