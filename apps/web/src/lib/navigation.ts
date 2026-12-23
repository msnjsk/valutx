import type { VaultItemType } from '@vaultx/shared-types';
import {
  Braces,
  CreditCard,
  Folder,
  IdCard,
  KeyRound,
  LayoutList,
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
      title: 'The generator is not available yet',
      text: 'It will create random passwords and passphrases on this device.',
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
export const NAV_ITEMS = NAV_GROUPS.flatMap((group) => group.items);
export const ITEM_TYPE_NAV = types;

/** Dashboard and settings have their own routes; the rest share /[section]. */
export function findSection(slug: string): NavItem | undefined {
  if (slug === 'settings') return undefined;
  return NAV_ITEMS.find((item) => item.href === `/${slug}`);
}

export const SETTINGS_SECTIONS = [
  {
    slug: 'account',
    label: 'Account',
    text: 'Email address, master password and account deletion.',
  },
  {
    slug: 'security',
    label: 'Security',
    text: 'Two-factor authentication, auto-lock and clipboard clearing.',
  },
  {
    slug: 'encryption',
    label: 'Encryption',
    text: 'Key derivation settings and vault key rotation.',
  },
  {
    slug: 'devices',
    label: 'Devices',
    text: 'Rename or revoke the devices that can sync your vault.',
  },
  {
    slug: 'sessions',
    label: 'Sessions',
    text: 'Review where you are signed in and sign out remotely.',
  },
  { slug: 'appearance', label: 'Appearance', text: 'Colour theme for this browser.' },
  {
    slug: 'notifications',
    label: 'Notifications',
    text: 'Choose which security events notify you.',
  },
  { slug: 'sync', label: 'Sync', text: 'Last successful sync, pending changes and conflicts.' },
  {
    slug: 'recovery',
    label: 'Recovery',
    text: 'Recovery key and emergency contact. Without one, a forgotten master password cannot be reset.',
  },
  { slug: 'export', label: 'Data export', text: 'Create an encrypted backup of your vault.' },
  { slug: 'import', label: 'Data import', text: 'Import CSV files from another password manager.' },
] as const;
