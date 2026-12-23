'use client';
import { Checkbox, Notice } from '@vaultx/ui';
import { errorText } from '@vaultx/vault-client';
import { useNotifications } from '@/components/notification-menu';
import { api } from '@/lib/api';
import { VaultLink } from '@/lib/navigate';
import { noticeOf } from '@/lib/notices';
import { useAction } from '@/lib/use-action';
import { useSession, useVault } from '@/lib/vault';
import { Block } from './block';

export function NotificationSettings() {
  const { shareMailEnabled } = useSession();
  const { refresh } = useVault();
  const { data, error: failure } = useNotifications();
  const { busy, error, run } = useAction();
  return (
    <>
      <Block
        title="Mails"
        text="Changes of your password, second factor and recovery, and everything about emergency access are always sent by mail, because they could be the work of somebody else. No mail names an item or a password."
      >
        <Checkbox
          checked={shareMailEnabled}
          disabled={busy}
          onChange={(event) => {
            const isOn = event.target.checked;
            void run(async () => {
              await api.updateSettings({ shareMailEnabled: isOn });
              await refresh();
            });
          }}
        >
          Send a mail when a link that I shared is opened for the first time
        </Checkbox>
        {error && <Notice tone="bad">{error}</Notice>}
      </Block>
      <Block
        title="Latest notifications"
        text="Kept for 90 days. Warnings about passwords and sync are found on this device, so the server does not know them. They are in the menu with the bell."
      >
        {failure && <Notice tone="bad">{errorText(failure)}</Notice>}
        {data?.length === 0 && <p className="text-sm text-ink-muted">No notifications.</p>}
        <ul className="divide-y divide-line text-sm">
          {data?.map(({ id, type, createdAt }) => {
            const { text, href } = noticeOf(type);
            return (
              <li key={id} className="py-2">
                <VaultLink href={href} className="underline underline-offset-4">
                  {text}
                </VaultLink>
                <p className="text-ink-muted">
                  {new Date(createdAt).toLocaleString(undefined, {
                    dateStyle: 'medium',
                    timeStyle: 'short',
                  })}
                </p>
              </li>
            );
          })}
        </ul>
      </Block>
    </>
  );
}
