import type { VaultItemType } from '@vaultx/shared-types';
import {
  Braces,
  ServerCog,
  CreditCard,
  Folder,
  IdCard,
  KeyRound,
  LayoutList,
  Link2,
  type LucideIcon,
  ScrollText,
  Settings,
  ShieldCheck,
  Star,
  StickyNote,
  Trash2,
  Vault,
  WandSparkles,
  Wifi,
} from 'lucide-react';

export interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  /** Shown on the page while the section has no content. */
  empty: { title: string; text: string };
  /** Pages that list vault items get the item table. */
  listsItems?: boolean;
  /** Set on the pages that show a single item category. */
  itemType?: VaultItemType;
}

const vault: NavItem[] = [
  { href: '/', label: 'Vault', icon: Vault, empty: { title: '', text: '' } },
  {
    href: '/favourites',
    label: 'Favourites',
    icon: Star,
    listsItems: true,
    empty: { title: 'No favourites', text: 'Items you star will be listed here.' },
  },
  {
    href: '/items',
    label: 'All items',
    icon: LayoutList,
    listsItems: true,
    empty: { title: 'Your vault is empty', text: 'Every saved item will be listed here.' },
  },
];

const types: NavItem[] = [
  {
    href: '/logins',
    label: 'Logins',
    icon: KeyRound,
    listsItems: true,
    itemType: 'login',
    empty: { title: 'No logins', text: 'Usernames, passwords and one-time codes for websites.' },
  },
  {
    href: '/secure-notes',
    label: 'Secure notes',
    icon: StickyNote,
    listsItems: true,
    itemType: 'secure-note',
    empty: { title: 'No secure notes', text: 'Private text that belongs with your passwords.' },
  },
  {
    href: '/cards',
    label: 'Cards',
    icon: CreditCard,
    listsItems: true,
    itemType: 'card',
    empty: { title: 'No cards', text: 'Credit and debit card details.' },
  },
  {
    href: '/identities',
    label: 'Identities',
    icon: IdCard,
    listsItems: true,
    itemType: 'identity',
    empty: { title: 'No identities', text: 'Names, addresses, passports and national ID details.' },
  },
  {
    href: '/wifi',
    label: 'Wi-Fi',
    icon: Wifi,
    listsItems: true,
    itemType: 'wifi',
    empty: { title: 'No Wi-Fi networks', text: 'Network names and their passwords.' },
  },
  {
    href: '/api-credentials',
    label: 'API credentials',
    icon: Braces,
    listsItems: true,
    itemType: 'api-credential',
    empty: { title: 'No API credentials', text: 'Keys, client IDs, client secrets and endpoints.' },
  },
  {
    href: '/software-licenses',
    label: 'Software licenses',
    icon: ScrollText,
    listsItems: true,
    itemType: 'software-license',
    empty: { title: 'No software licenses', text: 'License keys with purchase and expiry dates.' },
  },
];

const organise: NavItem[] = [
  {
    href: '/folders',
    label: 'Folders',
    icon: Folder,
    empty: {
      title: 'No folders',
      text: 'Group items. Deleting a folder will never delete its items.',
    },
  },
  {
    href: '/trash',
    label: 'Trash',
    icon: Trash2,
    listsItems: true,
    empty: {
      title: 'Trash is empty',
      text: 'Deleted items stay here until the retention period ends.',
    },
  },
];

const tools: NavItem[] = [
  {
    href: '/security',
    label: 'Security centre',
    icon: ShieldCheck,
    empty: {
      title: 'Nothing to check yet',
      text: 'Weak, reused and old passwords will be reported here. Checks run on this device.',
    },
  },
  {
    href: '/generator',
    label: 'Generator',
    icon: WandSparkles,
    empty: {
      title: '',
      text: '',
    },
  },
  {
    href: '/shares',
    label: 'Shared links',
    icon: Link2,
    empty: {
      title: 'No shared links',
      text: 'Open an item and choose Share to send a copy of it to somebody.',
    },
  },
  { href: '/settings', label: 'Settings', icon: Settings, empty: { title: '', text: '' } },
];

export const NAV_GROUPS: { label: string; items: NavItem[] }[] = [
  { label: 'Vault', items: vault },
  { label: 'Item types', items: types },
  { label: 'Organise', items: organise },
  { label: 'Tools', items: tools },
];
/** Shown to administrators only. The server decides who may read it. */
export const ADMIN_ITEM: NavItem = {
  href: '/admin',
  label: 'Administration',
  icon: ServerCog,
  empty: { title: '', text: '' },
};
export const NAV_ITEMS = NAV_GROUPS.flatMap((group) => group.items);
export const ITEM_TYPE_NAV = types;

export const SETTINGS_SECTIONS = [
  {
    slug: 'account',
    label: 'Account',
    text: 'Email address and master password.',
  },
  {
    slug: 'security',
    label: 'Security',
    text: 'Two-factor authentication, locking, clipboard, trash and password history.',
  },
  {
    slug: 'encryption',
    label: 'Encryption',
    text: 'Key derivation settings and vault key rotation.',
  },
  {
    slug: 'devices',
    label: 'Devices',
    text: 'Rename or revoke the devices that have signed in.',
  },
  {
    slug: 'sessions',
    label: 'Sessions',
    text: 'Where you are signed in, and what happened in your account.',
  },
  { slug: 'appearance', label: 'Appearance', text: 'Colour theme for this browser.' },
  {
    slug: 'notifications',
    label: 'Notifications',
    text: 'What VaultX tells you about, here and by mail.',
  },
  { slug: 'sync', label: 'Sync', text: 'Last successful sync, pending changes and conflicts.' },
  {
    slug: 'recovery',
    label: 'Recovery',
    text: 'Without a recovery key or an emergency contact, a forgotten master password means a lost vault.',
  },
  { slug: 'export', label: 'Data export', text: 'Create an encrypted backup of your vault.' },
  {
    slug: 'import',
    label: 'Data import',
    text: 'Restore a backup, or take over the CSV file of another password manager.',
  },
] as const;

export type VaultPageInfo = { title: string } & (
  | { kind: 'dashboard' }
  | { kind: 'section'; section: NavItem }
  /** `isExact` is false for /settings, which shows the first section. */
  | { kind: 'settings'; slug: (typeof SETTINGS_SECTIONS)[number]['slug']; isExact: boolean }
);
/** What an address of the vault shows. Undefined if there is no such page. */
export function findPage(pathname: string): VaultPageInfo | undefined {
  if (pathname === '/') return { kind: 'dashboard', title: 'Vault' };
  const [, first, second, ...more] = pathname.split('/');
  if (more.length > 0) return undefined;
  if (first === 'settings') {
    const slug = second ?? SETTINGS_SECTIONS[0].slug;
    const section = SETTINGS_SECTIONS.find((entry) => entry.slug === slug);
    return (
      section && {
        kind: 'settings',
        title: `${section.label} settings`,
        slug: section.slug,
        isExact: second !== undefined,
      }
    );
  }
  const section =
    second === undefined && [...NAV_ITEMS, ADMIN_ITEM].find(({ href }) => href === `/${first}`);
  return section ? { kind: 'section', title: section.label, section } : undefined;
}
export const typeIcon = (type: VaultItemType) =>
  ITEM_TYPE_NAV.find((entry) => entry.itemType === type)?.icon;
