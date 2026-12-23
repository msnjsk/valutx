'use client';
import {
  Button,
  Dialog,
  DialogContent,
  DialogTrigger,
  Menu,
  MenuContent,
  MenuItem,
  MenuNote,
  MenuTrigger,
  Tooltip,
} from '@vaultx/ui';
import { Bell, CircleUserRound, Lock, Menu as MenuIcon, Plus } from 'lucide-react';
import { useState } from 'react';
import { ITEM_TYPE_NAV } from '@/lib/navigation';
import type { Theme } from '@/lib/theme';
import { CommandSearch } from './command-search';
import { ServerStatus } from './server-status';
import { SidebarNav } from './sidebar-nav';
import { ThemeMenu } from './theme-menu';

function MobileNav() {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="ghost" size="icon" aria-label="Open navigation" className="md:hidden">
          <MenuIcon aria-hidden />
        </Button>
      </DialogTrigger>
      <DialogContent label="Navigation" placement="left">
        <SidebarNav onNavigate={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

function QuickAdd() {
  return (
    <Menu>
      <MenuTrigger asChild>
        <Button variant="primary" aria-label="Add item" className="px-2.5 sm:px-3">
          <Plus aria-hidden />
          <span className="hidden sm:inline">Add item</span>
        </Button>
      </MenuTrigger>
      <MenuContent>
        <MenuNote>Items cannot be saved until encryption is built.</MenuNote>
        {ITEM_TYPE_NAV.map(({ href, label, icon: Icon }) => (
          <MenuItem key={href} disabled>
            <Icon aria-hidden />
            {label}
          </MenuItem>
        ))}
      </MenuContent>
    </Menu>
  );
}

export function TopBar({ theme }: { theme: Theme }) {
  return (
    <header className="sticky top-0 z-30 flex h-14 items-center gap-1 border-b border-line bg-canvas px-3 sm:px-5">
      <MobileNav />
      <CommandSearch />
      <div className="ml-auto flex items-center gap-1 pl-2">
        <ServerStatus />
        <QuickAdd />
        <Menu>
          <MenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              aria-label="Notifications"
              className="max-sm:hidden"
            >
              <Bell aria-hidden />
            </Button>
          </MenuTrigger>
          <MenuContent>
            <MenuNote>No notifications.</MenuNote>
          </MenuContent>
        </Menu>
        <ThemeMenu initialTheme={theme} />
        <Menu>
          <MenuTrigger asChild>
            <Button variant="ghost" size="icon" aria-label="Account">
              <CircleUserRound aria-hidden />
            </Button>
          </MenuTrigger>
          <MenuContent>
            <MenuNote>You are not signed in. Accounts are not built yet.</MenuNote>
          </MenuContent>
        </Menu>
        <Tooltip content="There is no vault to lock yet.">
          {/* aria-disabled keeps the button focusable, so the reason can be read. */}
          <Button variant="ghost" size="icon" aria-label="Lock vault" aria-disabled>
            <Lock aria-hidden />
          </Button>
        </Tooltip>
      </div>
    </header>
  );
}
