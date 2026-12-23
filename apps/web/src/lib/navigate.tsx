'use client';
import type { AnchorHTMLAttributes, MouseEvent } from 'react';

/**
 * Changes the page inside the vault without asking the server. The router of Next.js would request
 * each page, and without a connection it would reload the document, which locks the vault.
 */
export function goTo(href: string): void {
  window.history.pushState(null, '', href);
  const { hash } = window.location;
  if (!hash) {
    window.scrollTo(0, 0);
    return;
  }
  // The security centre scrolls itself when it opens. This is for a link on the same page.
  document.getElementById(hash.slice(1))?.scrollIntoView();
}

/** For links from one page of the vault to another. */
export function VaultLink({
  href,
  onClick,
  children,
  ...props
}: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
  const follow = (event: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(event);
    const { button, ctrlKey, metaKey, shiftKey, altKey } = event;
    // Those open a new tab or window, which is up to the browser.
    if (event.defaultPrevented || button !== 0 || ctrlKey || metaKey || shiftKey || altKey) return;
    event.preventDefault();
    goTo(href);
  };
  return (
    <a href={href} onClick={follow} {...props}>
      {children}
    </a>
  );
}
