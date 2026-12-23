/** Puts one login into the page of the active tab, after the user chose it. */
import { askVault, type FillMessage, type FillResult } from '../messages';

export interface ActiveTab {
  id: number;
  url: string | undefined;
}

/** Opening the popup lets the extension see and use this one tab, until it shows another website. */
export async function activeTab(): Promise<ActiveTab | undefined> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab?.id === undefined ? undefined : { id: tab.id, url: tab.url };
}

export async function fillTab(tabId: number, id: string): Promise<FillResult> {
  // The main frame only. The answer names the document, so a page that comes later gets nothing.
  const [script] = await chrome.scripting.executeScript({
    target: { tabId },
    files: ['content.js'],
  });
  const { url } = await chrome.tabs.get(tabId);
  if (!script?.documentId || !url) return 'refused';
  // The vault decides again whether this login belongs to this address.
  const credential = await askVault({ type: 'credential', id, url });
  const message: FillMessage = { type: 'fill', origin: new URL(url).origin, ...credential };
  const { documentId } = script;
  return chrome.tabs.sendMessage<FillMessage, FillResult>(tabId, message, { documentId });
}

export const FILL_TEXT: Record<Exclude<FillResult, 'filled'>, string> = {
  'username-only':
    'The username is filled in. Continue on the page, then open VaultX again for the password.',
  'password-only': 'The password is filled in.',
  'no-form':
    'No login form was found on this page. You can copy the username and password instead.',
  refused: 'VaultX does not fill in this page, because it would not be safe.',
};
