'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, cn, Menu, MenuContent, MenuItem, MenuNote, MenuTrigger } from '@vaultx/ui';
import { Bell } from 'lucide-react';
import { useState } from 'react';
import { api } from '@/lib/api';
import { goTo } from '@/lib/navigate';
import { localNotices, noticeOf } from '@/lib/notices';
import { useVaultData } from '@/lib/vault-data';
import { useVaultHealth } from '@/lib/vault-health';

const KEY = ['account', 'notifications'];
const POLL_MS = 2 * 60_000;
export const useNotifications = () =>
  useQuery({
    queryKey: KEY,
    queryFn: () => api.notifications(),
    refetchInterval: POLL_MS,
    retry: false,
  });
const time = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

export function NotificationMenu() {
  const queries = useQueryClient();
  const { data = [] } = useNotifications();
  const snapshot = useVaultData();
  const { report } = useVaultHealth();
  // What was new when the menu opened stays marked while it is open.
  const [fresh, setFresh] = useState<ReadonlySet<string>>(new Set());
  const local = localNotices(report, snapshot);
  const unread = data.filter(({ read }) => !read);

  const change = (open: boolean) => {
    if (!open) return;
    setFresh(new Set(unread.map(({ id }) => id)));
    if (unread.length === 0) return;
    void api
      .readNotifications()
      .then(() => queries.invalidateQueries({ queryKey: KEY }))
      .catch(() => undefined);
  };
  const label = unread.length > 0 ? `Notifications: ${unread.length} new` : 'Notifications';
  return (
    <Menu onOpenChange={change}>
      <MenuTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={label} className="relative">
          <Bell aria-hidden />
          {unread.length > 0 && (
            <span aria-hidden className="absolute top-1.5 right-1.5 size-2 rounded-full bg-bad" />
          )}
        </Button>
      </MenuTrigger>
      <MenuContent className="max-h-[70vh] w-80 max-w-[calc(100vw-1rem)] overflow-y-auto">
        {local.length + data.length === 0 && <MenuNote>No notifications.</MenuNote>}
        {local.map(({ id, text, href }) => (
          <Entry key={id} text={text} href={href} detail="Found on this device" />
        ))}
        {data.slice(0, 20).map(({ id, type, createdAt }) => (
          <Entry key={id} {...noticeOf(type)} detail={time(createdAt)} isNew={fresh.has(id)} />
        ))}
      </MenuContent>
    </Menu>
  );
}

function Entry({
  text,
  href,
  detail,
  isNew = false,
}: {
  text: string;
  href: string;
  detail: string;
  isNew?: boolean;
}) {
  return (
    <MenuItem className="h-auto py-1.5" onSelect={() => goTo(href)}>
      <span className="min-w-0">
        <span className={cn('block text-pretty', isNew && 'font-medium')}>{text}</span>
        <span className="block text-xs text-ink-muted">
          {isNew && 'New, '}
          {detail}
        </span>
      </span>
    </MenuItem>
  );
}
