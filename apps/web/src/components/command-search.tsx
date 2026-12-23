'use client';
import { cn, Dialog, DialogContent, DialogTrigger } from '@vaultx/ui';
import { Search } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { type KeyboardEvent, useEffect, useId, useState } from 'react';
import { NAV_ITEMS } from '@/lib/navigation';

/** Opens with Ctrl/Cmd+K. Finds pages now; vault items join once they can be decrypted locally. */
export function CommandSearch() {
  const router = useRouter();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(0);
  const needle = query.trim().toLowerCase();
  // Match word starts, so that "se" finds Security and not Software licen-se-s.
  const results = NAV_ITEMS.filter((item) => ` ${item.label.toLowerCase()}`.includes(` ${needle}`));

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

  function go(href: string) {
    changeOpen(false);
    router.push(href);
  }

  function onInputKeyDown(event: KeyboardEvent) {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (step !== undefined && results.length > 0) {
      event.preventDefault();
      setSelected((selected + step + results.length) % results.length);
    } else if (event.key === 'Enter') {
      const target = results[selected];
      if (target) go(target.href);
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
      <DialogContent label="Search">
        <div className="flex items-center gap-2.5 border-b border-line px-4">
          <Search aria-hidden className="size-4 text-ink-muted" />
          <input
            autoFocus
            role="combobox"
            aria-label="Search pages"
            aria-expanded
            aria-controls={id}
            aria-activedescendant={results[selected] ? `${id}-${selected}` : undefined}
            autoComplete="off"
            spellCheck={false}
            placeholder="Go to a page"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setSelected(0);
            }}
            onKeyDown={onInputKeyDown}
            className="h-12 w-full bg-transparent outline-none placeholder:text-ink-muted"
          />
        </div>
        <ul id={id} role="listbox" aria-label="Pages" className="max-h-80 overflow-y-auto p-1.5">
          {results.map(({ href, label, icon: Icon }, index) => (
            <li
              key={href}
              id={`${id}-${index}`}
              role="option"
              aria-selected={index === selected}
              onMouseMove={() => setSelected(index)}
              onClick={() => go(href)}
              className={cn(
                'flex h-9 cursor-pointer items-center gap-2.5 rounded-md px-2.5 text-sm',
                index === selected && 'bg-hover',
              )}
            >
              <Icon aria-hidden className="size-4 text-ink-muted" />
              {label}
            </li>
          ))}
        </ul>
        {results.length === 0 && (
          <p className="px-4 pb-5 text-sm text-ink-muted">No page matches “{query}”.</p>
        )}
      </DialogContent>
    </Dialog>
  );
}
