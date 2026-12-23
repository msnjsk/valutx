'use client';
import type { VaultItemType } from '@vaultx/shared-types';
import { Button, Dialog, DialogClose, DialogContent } from '@vaultx/ui';
import { X } from 'lucide-react';
import { createContext, type ReactNode, use, useCallback, useMemo, useState } from 'react';
import { draftOf, emptyDraft, typeLabel } from '@/lib/items';
import { useVaultData } from '@/lib/vault-data';
import type { ItemDraft } from '@/lib/vault-store';
import { ItemForm } from './item-form';
import { ItemView } from './item-view';

type Panel =
  { mode: 'view'; id: string } | { mode: 'edit'; id: string } | { mode: 'new'; draft: ItemDraft };

interface Actions {
  show(id: string): void;
  create(type: VaultItemType, folderId?: string | null): void;
}
const PanelContext = createContext<Actions | null>(null);

/** The open item is state and not part of the address, so it does not get into the history. */
export function ItemPanelProvider({ children }: { children: ReactNode }) {
  const [panel, setPanel] = useState<Panel>();
  const show = useCallback((id: string) => setPanel({ mode: 'view', id }), []);
  const create = useCallback(
    (type: VaultItemType, folderId: string | null = null) =>
      setPanel({ mode: 'new', draft: emptyDraft(type, folderId) }),
    [],
  );
  const actions = useMemo(() => ({ show, create }), [show, create]);
  return (
    <PanelContext value={actions}>
      {children}
      <Dialog open={Boolean(panel)} onOpenChange={(open) => !open && setPanel(undefined)}>
        {panel && <Content panel={panel} setPanel={setPanel} />}
      </Dialog>
    </PanelContext>
  );
}

function Content({
  panel,
  setPanel,
}: {
  panel: Panel;
  setPanel: (panel: Panel | undefined) => void;
}) {
  const { items } = useVaultData();
  const item = panel.mode === 'new' ? undefined : items.get(panel.id);
  // Deleted for good, here or on another device.
  if (panel.mode !== 'new' && !item) return null;
  const label =
    panel.mode === 'new'
      ? `New ${typeLabel(panel.draft.type).toLowerCase()}`
      : panel.mode === 'edit'
        ? 'Edit item'
        : (item?.content.title ?? '');
  return (
    <DialogContent
      label={label}
      placement="right"
      // A click beside the form must not throw away what was typed.
      onInteractOutside={(event) => panel.mode !== 'view' && event.preventDefault()}
    >
      <div className="sticky top-0 z-10 flex items-center gap-2 border-b border-line bg-raised px-5 py-3">
        <p aria-hidden className="min-w-0 flex-1 truncate font-semibold">
          {label}
        </p>
        <DialogClose asChild>
          <Button variant="ghost" size="icon" aria-label="Close">
            <X aria-hidden />
          </Button>
        </DialogClose>
      </div>
      <div className="p-5">
        {panel.mode === 'new' && (
          <ItemForm
            initial={panel.draft}
            onSaved={(id) => setPanel({ mode: 'view', id })}
            onCancel={() => setPanel(undefined)}
          />
        )}
        {panel.mode === 'edit' && item && (
          <ItemForm
            key={item.id}
            item={item}
            initial={draftOf(item)}
            onSaved={(id) => setPanel({ mode: 'view', id })}
            onCancel={() => setPanel({ mode: 'view', id: item.id })}
          />
        )}
        {panel.mode === 'view' && item && (
          <ItemView
            key={item.id}
            item={item}
            onEdit={() => setPanel({ mode: 'edit', id: item.id })}
            onShow={(id) => setPanel({ mode: 'view', id })}
          />
        )}
      </div>
    </DialogContent>
  );
}

export function useItemPanel(): Actions {
  const actions = use(PanelContext);
  if (!actions) throw new Error('useItemPanel needs ItemPanelProvider');
  return actions;
}
