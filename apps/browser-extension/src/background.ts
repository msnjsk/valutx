/**
 * The service worker: takes messages of websites, sets the badge, and switches the script for
 * websites on and off. It has no key and no decrypted item, and stops whenever the browser likes.
 */
import {
  askVault,
  isExtensionPage,
  lockedNoticeSchema,
  pageMessageSchema,
  pageOf,
} from './messages';
import { ALL_SITES, closeStorageToPages, forgetToken, readLocal } from './storage';

const SCRIPT_ID = 'websites';

/** The script runs in websites only if the user allowed it, and never in the vault itself. */
async function updateWebsiteScript(): Promise<void> {
  const { server } = await readLocal();
  const isAllowed = await chrome.permissions.contains({ origins: ALL_SITES });
  const [present] = await chrome.scripting.getRegisteredContentScripts({ ids: [SCRIPT_ID] });
  if (present) await chrome.scripting.unregisterContentScripts({ ids: [SCRIPT_ID] });
  if (!server || !isAllowed) return;
  await chrome.scripting.registerContentScripts([
    {
      id: SCRIPT_ID,
      js: ['content.js'],
      matches: ALL_SITES,
      excludeMatches: [`${server}/*`],
      allFrames: false,
      runAt: 'document_idle',
    },
  ]);
}
let queue: Promise<unknown> = Promise.resolve();
const update = () => {
  queue = queue.then(updateWebsiteScript).catch(() => undefined);
};

async function setBadge(tabId: number, text: string): Promise<void> {
  await chrome.action.setBadgeBackgroundColor({ color: '#1d5bd8' });
  // The tab may be gone by now.
  await chrome.action.setBadgeText({ tabId, text }).catch(() => undefined);
}
async function clearBadges(): Promise<void> {
  for (const { id } of await chrome.tabs.query({})) if (id !== undefined) await setBadge(id, '');
}

async function onPageMessage(message: unknown, page: { tabId: number; url: string }) {
  const parsed = pageMessageSchema.safeParse(message);
  if (!parsed.success) return;
  const { server } = await readLocal();
  // The master password is typed there. The script is not in that page; this is the second lock.
  if (!server || new URL(page.url).origin === server) return;
  const { data } = parsed;
  if (data.type === 'submitted') {
    const { username, password } = data;
    await askVault({ type: 'submitted', ...page, username, password });
  }
  const { count, suggestion } = await askVault({ type: 'page', ...page });
  const isForm = data.type === 'submitted' || data.form;
  await setBadge(page.tabId, suggestion ? '+' : isForm && count > 0 ? String(count) : '');
}

chrome.runtime.onMessage.addListener((message: unknown, sender) => {
  const page = pageOf(sender, chrome.runtime.id);
  if (page) {
    // Locked: nothing is kept, and the website is told nothing.
    void onPageMessage(message, page).catch(() => undefined);
    return;
  }
  if (!isExtensionPage(sender, chrome.runtime.id)) return;
  const notice = lockedNoticeSchema.safeParse(message);
  if (!notice.success) return;
  if (notice.data.signedOut) void forgetToken();
  void clearBadges();
});
chrome.tabs.onRemoved.addListener((tabId) => {
  void askVault({ type: 'forget-tab', tabId }).catch(() => undefined);
});
chrome.storage.local.onChanged.addListener((changes) => {
  if ('server' in changes) update();
});
chrome.permissions.onAdded.addListener(update);
chrome.permissions.onRemoved.addListener(update);
chrome.runtime.onInstalled.addListener(update);
chrome.runtime.onStartup.addListener(update);
void closeStorageToPages();
