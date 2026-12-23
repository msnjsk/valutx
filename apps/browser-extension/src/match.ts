/**
 * Which saved login belongs to which website. The rules are in docs/security/AUTOFILL.md; change the
 * two together. The address always comes from the browser, never from the page.
 */
import { parse } from 'tldts';
import { type VaultItem, webAddress } from '@vaultx/vault-client';

export interface Site {
  origin: string;
  protocol: string;
  port: string;
  host: string;
  /** The part that one owner registers. Null for addresses without one, like localhost or an IP. */
  domain: string | null;
}

export function siteOf(address: string | undefined): Site | undefined {
  if (!address || !URL.canParse(address)) return undefined;
  const { origin, protocol, port, hostname: host } = new URL(address);
  // A final dot makes another origin out of the same name.
  if (!['http:', 'https:'].includes(protocol) || !host || host.endsWith('.')) return undefined;
  // Includes the private part of the Public Suffix List: a.github.io and b.github.io are strangers.
  const found = parse(host, { allowPrivateDomains: true });
  // For an ending that is on no list, nobody knows where the owner's part begins.
  const domain = found.isIcann || found.isPrivate ? found.domain : null;
  return { origin, protocol, port, host, domain };
}

/** Same scheme, same port, and the same host or at least the same registered domain. */
export const isSameSite = (a: Site, b: Site) =>
  a.protocol === b.protocol &&
  a.port === b.port &&
  (a.host === b.host || (a.domain !== null && a.domain === b.domain));

export const siteOfItem = ({ content }: VaultItem): Site | undefined =>
  content.type === 'login' ? siteOf(webAddress(content.values['url'])?.href) : undefined;

/** Logins for this page, those for exactly this host first. */
export function loginsFor(items: Iterable<VaultItem>, page: Site): VaultItem[] {
  return [...items]
    .flatMap((item) => {
      const site = item.trashedAt ? undefined : siteOfItem(item);
      return site && isSameSite(site, page) ? [{ item, exact: site.host === page.host }] : [];
    })
    .sort(
      (a, b) =>
        Number(b.exact) - Number(a.exact) ||
        Number(b.item.content.favourite) - Number(a.item.content.favourite) ||
        a.item.content.title.localeCompare(b.item.content.title),
    )
    .map(({ item }) => item);
}
