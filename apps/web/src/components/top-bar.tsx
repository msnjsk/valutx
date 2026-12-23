'use client';
import type { VaultItemType } from '@vaultx/shared-types';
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
import { useRef, useState } from 'react';
import { typeLabel } from '@vaultx/vault-client';
import { goTo } from '@/lib/navigate';
import { ITEM_TYPE_NAV } from '@/lib/navigation';
import type { Theme } from '@/lib/theme';
import { useSession, useVault } from '@/lib/vault';
import { useVaultData } from '@/lib/vault-data';
import { CommandSearch } from './command-search';
import { useSignOut } from './sign-out';
import { SyncStatus } from './sync-status';
import { SidebarNav } from './sidebar-nav';
import { ThemeMenu } from './theme-menu';
import { useItemPanel } from './vault/item-panel';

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
  const { writable } = useVaultData();
  const { create } = useItemPanel();
  const chosen = useRef<VaultItemType>(undefined);
  return (
    <Menu>
      <MenuTrigger asChild>
        <Button variant="primary" aria-label="Add item" className="px-2.5 sm:px-3">
          <Plus aria-hidden />
          <span className="hidden sm:inline">Add item</span>
        </Button>
      </MenuTrigger>
      <MenuContent
        onCloseAutoFocus={(event) => {
          // Only now: an open menu keeps the focus, and the form needs it.
          if (!chosen.current) return;
          event.preventDefault();
          create(chosen.current);
          chosen.current = undefined;
        }}
      >
        {!writable && <MenuNote>This server does not store vault items yet.</MenuNote>}
        {ITEM_TYPE_NAV.map(
          ({ itemType, icon: Icon }) =>
            itemType && (
              <MenuItem
                key={itemType}
                disabled={!writable}
                onSelect={() => {
                  chosen.current = itemType;
                }}
              >
                <Icon aria-hidden />
                {typeLabel(itemType)}
              </MenuItem>
            ),
        )}
      </MenuContent>
    </Menu>
  );
}

function AccountMenu() {
  const { signOut, dialog } = useSignOut();
  const { user } = useSession();
  return (
    <>
      <Menu>
        <MenuTrigger asChild>
          <Button variant="ghost" size="icon" aria-label="Account">
            <CircleUserRound aria-hidden />
          </Button>
        </MenuTrigger>
        <MenuContent>
          <MenuNote>{user.email}</MenuNote>
          <MenuItem onSelect={() => goTo('/settings/account')}>Account settings</MenuItem>
          <MenuItem onSelect={signOut}>Sign out</MenuItem>
        </MenuContent>
      </Menu>
      {dialog}
    </>
  );
}

export function TopBar({ theme }: { theme: Theme }) {
  const { lock } = useVault();
  return (
    <header className="sticky top-0 z-30 flex h-14 items-center gap-1 border-b border-line bg-canvas px-3 sm:px-5">
      <MobileNav />
      <CommandSearch />
      <div className="ml-auto flex items-center gap-1 pl-2">
        <SyncStatus />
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
        <AccountMenu />
        <Tooltip content="Lock vault">
          <Button variant="ghost" size="icon" aria-label="Lock vault" onClick={lock}>
            <Lock aria-hidden />
          </Button>
        </Tooltip>
      </div>
    </header>
  );
}
