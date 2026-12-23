'use client';
import { Button } from '@vaultx/ui';
import { Plus } from 'lucide-react';
import { useMemo } from 'react';
import { typeLabel } from '@/lib/items';
import type { NavItem } from '@/lib/navigation';
import { useVaultData } from '@/lib/vault-data';
import type { VaultItem } from '@/lib/vault-store';
import { ConfirmButton } from './confirm';
import { WhenLoaded } from './data-notice';
import { ItemList } from './item-list';
import { useItemPanel } from './item-panel';

export function SectionItems({ section }: { section: NavItem }) {
  const { items, writable, store } = useVaultData();
  const { create } = useItemPanel();
  const { href, itemType } = section;
  const trash = href === '/trash';
  const shown = useMemo(() => {
    const matches = ({ content, trashedAt }: VaultItem) => {
      if (Boolean(trashedAt) !== trash) return false;
      if (href === '/favourites') return content.favourite;
      return itemType === undefined || content.type === itemType;
    };
    return [...items.values()].filter(matches);
  }, [items, href, trash, itemType]);
  return (
    <WhenLoaded>
      {itemType && (
        <Button className="mb-4" disabled={!writable} onClick={() => create(itemType)}>
          <Plus aria-hidden />
          Add{' '}
          {itemType === 'wifi'
            ? 'Wi-Fi'
            : typeLabel(itemType).replace(/^[A-Z](?![A-Z])/, (c) => c.toLowerCase())}
        </Button>
      )}
      {trash && shown.length > 0 && (
        <ConfirmButton
          className="mb-4"
          disabled={!writable}
          title="Empty the trash?"
          text={`${shown.length === 1 ? 'One item is' : `${shown.length} items are`} removed from the server together with the password history. This cannot be undone.`}
          confirm="Empty trash"
          onConfirm={() => store.save(shown.map(({ id }) => ({ op: 'purge-item', id })))}
        >
          Empty trash
        </ConfirmButton>
      )}
      <ItemList
        key={href}
        items={shown}
        empty={{ icon: section.icon, ...section.empty }}
        {...(itemType ? { itemType } : {})}
        trash={trash}
      />
    </WhenLoaded>
  );
}
