'use client';
import { cn, Dialog, DialogContent, DialogTrigger } from '@vaultx/ui';
import { type LucideIcon, Search } from 'lucide-react';
import { type KeyboardEvent, useEffect, useId, useMemo, useRef, useState } from 'react';
import { accountOf, searchItems, SORTS, typeLabel, websiteOf } from '@vaultx/vault-client';
import { typeIcon } from '@/lib/navigation';
import { goTo } from '@/lib/navigate';
import { ADMIN_ITEM, NAV_ITEMS } from '@/lib/navigation';
import { useSession } from '@/lib/vault';
import { useVaultData } from '@/lib/vault-data';
import { useItemPanel } from './vault/item-panel';

interface Result {
  key: string;
  label: string;
  detail: string;
  icon: LucideIcon | undefined;
  open: () => void;
}
const MAX_ITEMS = 20;

/** Opens with Ctrl/Cmd+K. Finds pages and items, both on this device only. */
export function CommandSearch() {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(0);
  const chosen = useRef<Result>(undefined);
  const needle = query.trim().toLowerCase();
  const { items, folders, tags } = useVaultData();
  const { show } = useItemPanel();
  const { isAdmin } = useSession();
  const results = useMemo((): Result[] => {
    // Match word starts, so that "se" finds Security and not Software licen-se-s.
    const all = isAdmin ? [...NAV_ITEMS, ADMIN_ITEM] : NAV_ITEMS;
    const pages = all.filter(({ label }) => ` ${label.toLowerCase()}`.includes(` ${needle}`));
    const live = needle ? [...items.values()].filter(({ trashedAt }) => !trashedAt) : [];
    const found = searchItems(live, needle, { folders, tags }).sort(SORTS.name.compare);
    return [
      ...pages.map(({ href, label, icon }) => ({
        key: href,
        label,
        detail: '',
        icon,
        open: () => goTo(href),
      })),
      ...found.slice(0, MAX_ITEMS).map((item) => ({
        key: item.id,
        label: item.content.title,
        detail: accountOf(item) || websiteOf(item) || typeLabel(item.content.type),
        icon: typeIcon(item.content.type),
        open: () => show(item.id),
      })),
    ];
  }, [needle, items, folders, tags, show, isAdmin]);

  function changeOpen(next: boolean) {
    setOpen(next);
    setQuery('');
    setSelected(0);
  }

  useEffect(() => {
    function onKeyDown(event: globalThis.KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        changeOpen(true);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  function go(result: Result) {
    chosen.current = result;
    changeOpen(false);
  }

  /**
   * Closing gives the focus back to the button. An item panel that is open by then takes that for a
   * click beside it and closes, so the result opens afterwards.
   */
  function afterClose() {
    const result = chosen.current;
    chosen.current = undefined;
    if (result) queueMicrotask(result.open);
  }

  function onInputKeyDown(event: KeyboardEvent) {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (step !== undefined && results.length > 0) {
      event.preventDefault();
      setSelected((selected + step + results.length) % results.length);
    } else if (event.key === 'Enter') {
      const target = results[selected];
      if (target) go(target);
    }
  }

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogTrigger
        aria-label="Search"
        className="flex h-9 items-center gap-2 rounded-md border border-line bg-surface px-2.5 text-sm text-ink-muted transition-colors hover:border-line-strong sm:w-full sm:max-w-sm"
      >
        <Search aria-hidden className="size-4" />
        <span className="hidden sm:inline">Search</span>
        <kbd className="ml-auto hidden font-mono text-xs sm:inline">Ctrl K</kbd>
      </DialogTrigger>
      <DialogContent label="Search" onCloseAutoFocus={afterClose}>
        <div className="flex items-center gap-2.5 border-b border-line px-4">
          <Search aria-hidden className="size-4 text-ink-muted" />
          <input
            autoFocus
            role="combobox"
            aria-label="Search items and pages"
            aria-expanded
            aria-controls={id}
            aria-activedescendant={results[selected] ? `${id}-${selected}` : undefined}
            autoComplete="off"
            spellCheck={false}
            placeholder="Find an item or a page"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setSelected(0);
            }}
            onKeyDown={onInputKeyDown}
            className="h-12 w-full bg-transparent outline-none placeholder:text-ink-muted"
          />
        </div>
        <ul id={id} role="listbox" aria-label="Results" className="max-h-80 overflow-y-auto p-1.5">
          {results.map((result, index) => (
            <li
              key={result.key}
              id={`${id}-${index}`}
              role="option"
              aria-selected={index === selected}
              onMouseMove={() => setSelected(index)}
              onClick={() => go(result)}
              className={cn(
                'flex h-9 cursor-pointer items-center gap-2.5 rounded-md px-2.5 text-sm',
                index === selected && 'bg-hover',
              )}
            >
              {result.icon && (
                <result.icon aria-hidden className="size-4 shrink-0 text-ink-muted" />
              )}
              <span className="truncate">{result.label}</span>
              <span className="ml-auto max-w-1/2 truncate text-ink-muted">{result.detail}</span>
            </li>
          ))}
        </ul>
        {results.length === 0 && (
          <p className="px-4 pb-5 text-sm text-ink-muted">Nothing matches “{query}”.</p>
        )}
      </DialogContent>
    </Dialog>
  );
}
