/** Everything that parts of the extension say to each other, and who may say it. */
import { z } from 'zod';

type Sender = Pick<
  chrome.runtime.MessageSender,
  'id' | 'tab' | 'origin' | 'url' | 'frameId' | 'documentLifecycle'
>;

/**
 * A page of this extension, or its service worker. No website can frame such a page: none is listed as
 * web accessible. For the service worker the browser names only the address. A script in a website
 * always has a tab, and the origin of the website.
 */
export function isExtensionPage({ id, tab, origin, url }: Sender, extensionId: string): boolean {
  const own = `chrome-extension://${extensionId}`;
  const isWorker = !origin && !tab && url === `${own}/background.js`;
  return id === extensionId && (origin === own || isWorker);
}

/**
 * Our script in the main frame of a website. The address is what the browser says about the sender.
 * Nothing in the message can replace it.
 */
export function pageOf(
  { id, tab, origin, url, frameId, documentLifecycle = 'active' }: Sender,
  extensionId: string,
): { tabId: number; url: string } | undefined {
  if (id !== extensionId || tab?.id === undefined || frameId !== 0) return undefined;
  if (documentLifecycle !== 'active' || !url || !URL.canParse(url)) return undefined;
  const page = new URL(url);
  // A sandboxed page has the origin "null" and the address of its host.
  if (!['http:', 'https:'].includes(page.protocol) || page.origin !== origin) return undefined;
  return { tabId: tab.id, url };
}

const text = z.string().max(10_000);
/** From a website. It gets no answer, so it never learns anything about the vault. */
export const pageMessageSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('page'), form: z.boolean() }),
  z.strictObject({ type: z.literal('submitted'), username: text, password: text }),
]);
export type PageMessage = z.infer<typeof pageMessageSchema>;

const id = z.uuid();
const tabId = z.int();
const url = z.string();
/** To the page that holds the open vault, from other pages of the extension only. */
export const vaultRequestSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('view'),
    query: text,
    url: url.optional(),
    tabId: tabId.optional(),
    recent: z.array(id),
  }),
  z.strictObject({ type: z.literal('reload') }),
  z.strictObject({
    type: z.literal('secret'),
    id,
    field: z.enum(['username', 'password', 'code']),
  }),
  z.strictObject({ type: z.literal('credential'), id, url }),
  z.strictObject({ type: z.literal('page'), tabId, url }),
  z.strictObject({ type: z.literal('submitted'), tabId, url, username: text, password: text }),
  z.strictObject({ type: z.literal('accept'), tabId }),
  z.strictObject({ type: z.literal('dismiss'), tabId }),
  z.strictObject({ type: z.literal('forget-tab'), tabId }),
  z.strictObject({ type: z.literal('copied') }),
  z.strictObject({ type: z.literal('lock') }),
]);
export type VaultRequest = z.infer<typeof vaultRequestSchema>;

/** What a list shows. Never a secret. */
export interface LoginSummary {
  id: string;
  title: string;
  username: string;
  site: string;
  hasPassword: boolean;
  hasCode: boolean;
}
export interface Suggestion {
  kind: 'save' | 'update';
  site: string;
  username: string;
  title: string;
}
export interface VaultView {
  status: 'loading' | 'ready' | 'failed';
  /** The server has less than before, or did not answer. */
  older: boolean;
  stale: boolean;
  writable: boolean;
  matches: LoginSummary[];
  recent: LoginSummary[];
  found: LoginSummary[];
  suggestion: Suggestion | null;
}
export interface Credential {
  username: string;
  password: string;
}
export interface VaultReplies {
  view: VaultView;
  reload: null;
  secret: string;
  credential: Credential;
  page: { count: number; suggestion: boolean };
  submitted: null;
  accept: null;
  dismiss: null;
  'forget-tab': null;
  copied: null;
  lock: null;
}
export type VaultReply<T extends VaultRequest['type'] = VaultRequest['type']> =
  { ok: true; value: VaultReplies[T] } | { ok: false; error: string };

/** The vault closed itself: after some time, or because the server ended the session. */
export const lockedNoticeSchema = z.strictObject({
  to: z.literal('extension'),
  type: z.literal('locked'),
  signedOut: z.boolean(),
});
export type LockedNotice = z.infer<typeof lockedNoticeSchema>;

export class LockedError extends Error {}

/** Asks the open vault. Without one nobody answers. */
export async function askVault<T extends VaultRequest['type']>(
  request: Extract<VaultRequest, { type: T }>,
): Promise<VaultReplies[T]> {
  const reply = await chrome.runtime
    .sendMessage<unknown, VaultReply<T> | undefined>({ to: 'vault', request })
    .catch(() => undefined);
  if (!reply) throw new LockedError();
  if (!reply.ok) throw new Error(reply.error);
  return reply.value;
}

/** To our script in one document of one tab. It checks the origin again before it types. */
export interface FillMessage extends Credential {
  type: 'fill';
  origin: string;
}
export type FillResult = 'filled' | 'username-only' | 'password-only' | 'no-form' | 'refused';
