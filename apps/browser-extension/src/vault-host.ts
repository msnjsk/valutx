/**
 * The open vault. It lives in a hidden page of the extension (offscreen.html), because the service
 * worker is stopped by the browser after half a minute. Key and decrypted items are only in the
 * memory of that page, and locking closes the page. THREAT_MODEL.md, D8.
 */
import { createApiClient } from '@vaultx/api-client';
import { currentTotpCode, type VaultKey } from '@vaultx/crypto';
import {
  changeItem,
  draftOf,
  emptyDraft,
  errorText,
  readSeen,
  searchItems,
  type VaultApi,
  type VaultItem,
  VaultStore,
  websiteOf,
} from '@vaultx/vault-client';
import { isSameSite, loginsFor, siteOf } from './match';
import type { LoginSummary, Suggestion, VaultReplies, VaultRequest, VaultView } from './messages';

/** From the popup, which has just opened the key. A `CryptoKey` that cannot be exported. */
export interface Handover {
  vaultKey: VaultKey;
  server: string;
  token: string;
  autoLockSeconds: number;
  clipboardClearSeconds: number;
  writable: boolean;
}
export const HANDOVER_CHANNEL = 'vaultx-handover';

interface Capture {
  url: string;
  username: string;
  password: string;
  at: number;
}
const CAPTURE_MS = 10 * 60_000;
const RELOAD_MS = 60_000;
const MAX_FOUND = 30;
/** Requests of the service worker. They come from websites, so they are no sign of the user. */
const NOT_BY_USER: VaultRequest['type'][] = ['page', 'submitted', 'forget-tab'];

const nameOf = ({ content: { values } }: VaultItem) => values['username'] ?? values['email'] ?? '';
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
function summary(item: VaultItem): LoginSummary {
  const { title, values } = item.content;
  return {
    id: item.id,
    title,
    username: nameOf(item),
    site: websiteOf(item),
    hasPassword: Boolean(values['password']),
    hasCode: Boolean(values['totp']),
  };
}
/** A fixed text for the user. */
class Refusal extends Error {}

export class VaultHost {
  private open:
    | { store: VaultStore; handover: Handover; loadedAt: number; captures: Map<number, Capture> }
    | undefined;
  private usedAt = 0;

  constructor(
    private readonly events: {
      onLocked: (signedOut: boolean) => void;
      clearClipboard: () => void;
    },
    private readonly connect: (handover: Handover, onSignedOut: () => void) => VaultApi = (
      { server, token },
      onSignedOut,
    ) => createApiClient({ baseUrl: `${server}/api/v1`, token: () => token, onSignedOut }),
  ) {}
  private clipboardTimer: ReturnType<typeof setTimeout> | undefined;

  async start(handover: Handover): Promise<void> {
    this.open?.store.close();
    const { vaultId, keyVersion } = handover.vaultKey;
    const seen = await readSeen(vaultId);
    const api = this.connect(handover, () => this.lock(true));
    const store = new VaultStore(api, handover.vaultKey, keyVersion, undefined, seen, vaultId);
    this.open = { store, handover, loadedAt: Date.now(), captures: new Map() };
    this.usedAt = Date.now();
    await store.load();
  }

  lock(signedOut = false): void {
    if (!this.open) return;
    this.open.store.close();
    this.open = undefined;
    if (this.clipboardTimer) this.clearClipboard();
    this.events.onLocked(signedOut);
  }

  /** Called often. Compares times, because timers stand still while the computer sleeps. */
  lockIfIdle(): void {
    const limit = (this.open?.handover.autoLockSeconds ?? 0) * 1000;
    if (this.open && Date.now() - this.usedAt >= limit) this.lock();
  }

  /** Undefined if the vault is locked. */
  async handle<T extends VaultRequest['type']>(
    request: Extract<VaultRequest, { type: T }>,
  ): Promise<{ ok: true; value: VaultReplies[T] } | { ok: false; error: string } | undefined> {
    this.lockIfIdle();
    if (!this.open) return undefined;
    if (!NOT_BY_USER.includes(request.type)) this.usedAt = Date.now();
    try {
      return { ok: true, value: (await this.answer(request)) as VaultReplies[T] };
    } catch (error) {
      return { ok: false, error: error instanceof Refusal ? error.message : errorText(error) };
    }
  }

  private async answer(request: VaultRequest): Promise<VaultReplies[VaultRequest['type']]> {
    const { open } = this;
    if (!open) throw new Refusal('The vault is locked.');
    const { store, captures } = open;
    switch (request.type) {
      case 'view':
        if (Date.now() - open.loadedAt > RELOAD_MS) this.reload();
        return this.view(request);
      case 'reload':
        open.loadedAt = Date.now();
        await store.load();
        return null;
      case 'secret':
        return this.secret(this.login(request.id), request.field);
      case 'credential': {
        const page = siteOf(request.url);
        const item = page && loginsFor(this.items(), page).find(({ id }) => id === request.id);
        if (!item) throw new Refusal('This login does not belong to this website.');
        return { username: nameOf(item), password: item.content.values['password'] ?? '' };
      }
      case 'page': {
        const page = siteOf(request.url);
        const suggestion = this.suggestion(request.tabId) !== undefined;
        return { count: page ? loginsFor(this.items(), page).length : 0, suggestion };
      }
      case 'submitted':
        this.capture(request);
        return null;
      case 'accept':
        await this.accept(request.tabId);
        return null;
      case 'dismiss':
      case 'forget-tab':
        captures.delete(request.tabId);
        return null;
      case 'copied':
        clearTimeout(this.clipboardTimer);
        this.clipboardTimer = setTimeout(
          () => this.clearClipboard(),
          open.handover.clipboardClearSeconds * 1000,
        );
        return null;
      case 'lock':
        this.lock();
        return null;
    }
  }

  private clearClipboard(): void {
    clearTimeout(this.clipboardTimer);
    this.clipboardTimer = undefined;
    this.events.clearClipboard();
  }
  private reload(): void {
    if (!this.open) return;
    this.open.loadedAt = Date.now();
    void this.open.store.load();
  }
  private items(): VaultItem[] {
    const { items } = this.open?.store.snapshot() ?? {};
    return [...(items?.values() ?? [])].filter(
      ({ content, trashedAt }) => content.type === 'login' && !trashedAt,
    );
  }
  private login(id: string): VaultItem {
    const item = this.items().find((entry) => entry.id === id);
    if (!item) throw new Refusal('This login is not in the vault any more.');
    return item;
  }

  private view({ query, url, tabId, recent }: Extract<VaultRequest, { type: 'view' }>): VaultView {
    const { store, handover } = this.open ?? {};
    const snapshot = store?.snapshot();
    const items = this.items();
    const page = siteOf(url);
    const words = query.trim();
    const suggestion = tabId === undefined ? undefined : this.suggestion(tabId);
    return {
      status: snapshot?.status ?? 'loading',
      older: snapshot?.older ?? false,
      stale: snapshot?.stale ?? false,
      writable: handover?.writable ?? false,
      matches: page ? loginsFor(items, page).map(summary) : [],
      recent: recent.flatMap((id) => items.filter((item) => item.id === id).map(summary)),
      found:
        words && snapshot
          ? searchItems(items, words, snapshot)
              .sort((a, b) => a.content.title.localeCompare(b.content.title))
              .slice(0, MAX_FOUND)
              .map(summary)
          : [],
      suggestion: suggestion?.shown ?? null,
    };
  }

  private async secret(item: VaultItem, field: 'username' | 'password' | 'code'): Promise<string> {
    const value =
      field === 'username' ? nameOf(item) : item.content.values[field === 'code' ? 'totp' : field];
    if (!value) throw new Refusal('This login has no such entry.');
    if (field !== 'code') return value;
    return (await currentTotpCode(value)).code;
  }

  // ---------------------------------------------------------------- Logins typed on a website

  private capture({
    tabId,
    url,
    username,
    password,
  }: Extract<VaultRequest, { type: 'submitted' }>) {
    const { open } = this;
    const page = siteOf(url);
    if (!open?.handover.writable || !page) return;
    const before = this.captured(tabId);
    const beforeSite = siteOf(before?.url);
    // The name was typed one step earlier, on the same website.
    const known = before && beforeSite && isSameSite(beforeSite, page) ? before.username : '';
    open.captures.set(tabId, { url, username: username || known, password, at: Date.now() });
  }
  private captured(tabId: number): Capture | undefined {
    const capture = this.open?.captures.get(tabId);
    if (capture && Date.now() - capture.at < CAPTURE_MS) return capture;
    this.open?.captures.delete(tabId);
    return undefined;
  }

  private suggestion(
    tabId: number,
  ): { shown: Suggestion; capture: Capture; page: string; item?: VaultItem } | undefined {
    const capture = this.captured(tabId);
    const page = siteOf(capture?.url);
    const { status, older } = this.open?.store.snapshot() ?? {};
    // Without the whole vault nobody knows what is new.
    if (!capture?.password || !page || status !== 'ready' || older) return undefined;
    const { username, password } = capture;
    const logins = loginsFor(this.items(), page);
    const named = username ? logins.filter((item) => same(nameOf(item), username)) : logins;
    if (named.some(({ content }) => content.values['password'] === password)) return undefined;
    // Without a name it has to be clear which login is meant.
    const item = username || named.length === 1 ? named[0] : undefined;
    const site = page.host.replace(/^www\./, '');
    const title = item?.content.title ?? site;
    const shown: Suggestion = { kind: item ? 'update' : 'save', site, username, title };
    return { shown, capture, page: page.origin, ...(item ? { item } : {}) };
  }

  private async accept(tabId: number): Promise<void> {
    const found = this.suggestion(tabId);
    const { open } = this;
    if (!found || !open) throw new Refusal('There is nothing to save any more.');
    const { shown, item, page } = found;
    const { username, password } = found.capture;
    if (item) {
      const draft = draftOf(item);
      const content = { ...draft, values: { ...draft.values, password } };
      await open.store.save([changeItem(item, content)]);
    } else {
      const values = { url: page, ...(username ? { username } : {}), password };
      const content = { ...emptyDraft('login'), title: shown.title, values };
      await open.store.save([{ op: 'put-item', id: crypto.randomUUID(), basedOn: 0, content }]);
    }
    open.captures.delete(tabId);
  }
}
